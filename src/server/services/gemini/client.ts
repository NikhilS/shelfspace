import {type Decisions, GoogleGenAI, ThinkingLevel} from '@google/genai';
import {hasControlCharacters} from '../../../schemas/common';
import {
  type DecisionAnswerPayload,
  validateDecisionResponse,
} from '../../../schemas/decisions';
import {
  geminiDecisionLimiter,
  geminiEmbeddingLimiter,
  geminiLimiter,
  type ProviderQuotaScheduler,
  type SchedulePriority,
  type ScheduleTaskOptions,
} from '../scheduler';
import {serverLogger} from '../../logging/logger';

export const GEMINI_GENERATIVE_MODEL = 'gemini-helium' as const;
export const GEMINI_DECISION_MODEL = 'gemini-decision-2' as const;
export const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2' as const;
export const GEMINI_IMAGE_MODEL = 'gemini-nano-banana-3' as const;
export const MAX_DECISION_QUESTIONS = 1000;
export const MIN_DECISION_OPTIONS = 2;
export const MAX_DECISION_OPTIONS = 255;

export const logger = {
  info: (msg: string): void => {
    serverLogger.info(msg);
  },
  warn: (msg: string): void => {
    serverLogger.warn(msg);
  },
  error: (msg: string): void => {
    serverLogger.error(msg);
  },
};

export function isApiKeyError(err: unknown): boolean {
  if (!err) {
    return false;
  }
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : typeof (err as {message?: unknown}).message === 'string'
          ? (err as {message: string}).message
          : '';
  return (
    msg.includes('GEMINI_API_KEY') ||
    msg.includes('key not valid') ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('INVALID_ARGUMENT') ||
    msg.includes('API key')
  );
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'AI features require a valid GEMINI_API_KEY. Please set this in the Settings > Secrets menu.',
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function getGeminiDecisionClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'AI features require a valid GEMINI_API_KEY. Please set this in the Settings > Secrets menu.',
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: 'v1beta',
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface DecisionBatchRequest {
  input: Decisions.CreateDecisionRequest['input'];
  questions: Decisions.CreateDecisionRequest['questions'];
  model?: string;
  operation?: string;
}

export function assertValidDecisionQuestions(
  questions: Decisions.CreateDecisionRequest['questions'],
): void {
  const entries = Object.entries(questions);
  if (entries.length < 1 || entries.length > MAX_DECISION_QUESTIONS) {
    throw new Error(
      `Gemini Decisions requires between 1 and ${MAX_DECISION_QUESTIONS} questions per request (received ${entries.length}).`,
    );
  }

  for (const [questionId, question] of entries) {
    if (!questionId.trim() || hasControlCharacters(questionId)) {
      throw new Error(
        `Invalid Gemini Decisions question identifier '${questionId}'.`,
      );
    }
    if (question.type === 'choice') {
      const optionKeys = Object.keys(question.criteria);
      if (
        optionKeys.length < MIN_DECISION_OPTIONS ||
        optionKeys.length > MAX_DECISION_OPTIONS
      ) {
        throw new Error(
          `Choice question '${questionId}' must define between ${MIN_DECISION_OPTIONS} and ${MAX_DECISION_OPTIONS} options (received ${optionKeys.length}).`,
        );
      }
      for (const optionKey of optionKeys) {
        if (
          !optionKey ||
          optionKey !== optionKey.trim() ||
          hasControlCharacters(optionKey)
        ) {
          throw new Error(
            `Choice question '${questionId}' contains an invalid option key '${optionKey}'.`,
          );
        }
      }
    } else if (question.type === 'score') {
      if (
        question.criteria.length < MIN_DECISION_OPTIONS ||
        question.criteria.length > MAX_DECISION_OPTIONS
      ) {
        throw new Error(
          `Score question '${questionId}' must define between ${MIN_DECISION_OPTIONS} and ${MAX_DECISION_OPTIONS} rubric levels (received ${question.criteria.length}).`,
        );
      }
      for (const level of question.criteria) {
        if (!level || !level.trim()) {
          throw new Error(
            `Score question '${questionId}' contains an empty rubric level description.`,
          );
        }
      }
    }
  }
}

/**
 * First-class provider wrapper for Gemini Structured Extraction & Literary Insights.
 * Participates in both Local (`gemini-structured` token bucket) and Global (`GlobalProviderGovernor`)
 * rate limiting with INTERACTIVE > BATCH priority preemption.
 */
export class GeminiStructuredProvider {
  readonly id = 'gemini-structured' as const;
  readonly name = 'Gemini AI' as const;
  readonly scheduler: ProviderQuotaScheduler = geminiLimiter;

  isAvailable(): boolean {
    const apiKey = process.env.GEMINI_API_KEY;
    return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  }

  async generateContent(
    options: Parameters<GoogleGenAI['models']['generateContent']>[0],
    scheduleOptions?: ScheduleTaskOptions,
  ): ReturnType<GoogleGenAI['models']['generateContent']> {
    const ai = getGeminiClient();
    if (scheduleOptions && Object.keys(scheduleOptions).length > 0) {
      return this.scheduler.schedule(scheduleOptions, () =>
        ai.models.generateContent(options),
      );
    }
    return this.scheduler.schedule(() => ai.models.generateContent(options));
  }

  async generateContentStream(
    options: Parameters<GoogleGenAI['models']['generateContentStream']>[0],
    scheduleOptions?: ScheduleTaskOptions,
  ): ReturnType<GoogleGenAI['models']['generateContentStream']> {
    const ai = getGeminiClient();
    if (scheduleOptions && Object.keys(scheduleOptions).length > 0) {
      return this.scheduler.schedule(scheduleOptions, () =>
        ai.models.generateContentStream(options),
      );
    }
    return this.scheduler.schedule({priority: 'INTERACTIVE'}, () =>
      ai.models.generateContentStream(options),
    );
  }
}

/**
 * First-class provider wrapper for Gemini Decisions API (`gemini-decision-2` on `v1beta`).
 * Evaluates calibrated `noul`, `choice`, and `score` rubrics in a single forward pass
 * with dual-lane `ProviderQuotaScheduler` governance and runtime Zod validation.
 */
export class GeminiDecisionProvider {
  readonly id = 'gemini-decision' as const;
  readonly name = 'Gemini Decisions' as const;
  readonly scheduler: ProviderQuotaScheduler =
    geminiDecisionLimiter ?? geminiLimiter;

  isAvailable(): boolean {
    const apiKey = process.env.GEMINI_API_KEY;
    return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  }

  createClient(): GoogleGenAI {
    return getGeminiDecisionClient();
  }

  async decide(
    request: DecisionBatchRequest,
    scheduleOptions?: ScheduleTaskOptions,
  ): Promise<Record<string, DecisionAnswerPayload>> {
    assertValidDecisionQuestions(request.questions);
    const ai = this.createClient();
    const requestOptions = scheduleOptions?.signal
      ? {fetch_options: {signal: scheduleOptions.signal}}
      : undefined;

    const executeDecision = async () => {
      const rawResponse = await ai.decisions.create(
        {
          model: request.model ?? GEMINI_DECISION_MODEL,
          input: request.input,
          questions: request.questions,
          api_version: 'v1beta',
        },
        requestOptions,
      );
      const validated = validateDecisionResponse(
        rawResponse,
        request.operation ?? 'gemini.decisions.create',
      );
      return validated.answers;
    };

    if (scheduleOptions && Object.keys(scheduleOptions).length > 0) {
      return this.scheduler.schedule(scheduleOptions, executeDecision);
    }
    return this.scheduler.schedule({priority: 'BATCH'}, executeDecision);
  }
}

/**
 * First-class provider wrapper for Gemini Vector Embeddings (`gemini-embedding-2`).
 * Ensures embedding generation participates in dual-lane priority scheduling and 429 cooldowns.
 */
export class GeminiEmbeddingProvider {
  readonly id = 'gemini-embedding' as const;
  readonly name = 'Gemini Embeddings' as const;
  readonly scheduler: ProviderQuotaScheduler =
    geminiEmbeddingLimiter ?? geminiLimiter;

  isAvailable(): boolean {
    const apiKey = process.env.GEMINI_API_KEY;
    return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  }

  async embedText(
    text: string,
    scheduleOptions?: ScheduleTaskOptions,
  ): Promise<number[]> {
    const ai = getGeminiClient();
    const task = async () => {
      const embedResponse = await ai.models.embedContent({
        model: GEMINI_EMBEDDING_MODEL,
        contents: text,
      });
      return embedResponse?.embeddings?.[0]?.values || [];
    };

    if (scheduleOptions && Object.keys(scheduleOptions).length > 0) {
      return this.scheduler.schedule(scheduleOptions, task);
    }
    return this.scheduler.schedule({priority: 'BATCH'}, task);
  }
}

export const geminiStructuredProvider = new GeminiStructuredProvider();
export const geminiDecisionProvider = new GeminiDecisionProvider();
export const geminiEmbeddingProvider = new GeminiEmbeddingProvider();

/**
 * Centrally rate-limited wrapper for generateContent.
 * Supports optional schedule priority (`INTERACTIVE` | `BATCH`) and AbortSignal.
 */
export async function generateContentWithLimiter(
  options: Parameters<GoogleGenAI['models']['generateContent']>[0],
  scheduleOptions?: ScheduleTaskOptions,
): ReturnType<GoogleGenAI['models']['generateContent']> {
  return geminiStructuredProvider.generateContent(options, scheduleOptions);
}

/**
 * Centrally rate-limited streaming wrapper for `generateContentStream`.
 */
export async function generateContentStreamWithLimiter(
  options: Parameters<GoogleGenAI['models']['generateContentStream']>[0],
  scheduleOptions?: ScheduleTaskOptions,
): ReturnType<GoogleGenAI['models']['generateContentStream']> {
  return geminiStructuredProvider.generateContentStream(
    options,
    scheduleOptions,
  );
}

/**
 * Centrally rate-limited wrapper for Gemini Decisions API (`gemini-decision-2`).
 */
export async function decideWithLimiter(
  request: DecisionBatchRequest,
  scheduleOptions?: ScheduleTaskOptions,
): Promise<Record<string, DecisionAnswerPayload>> {
  return geminiDecisionProvider.decide(request, scheduleOptions);
}

export function handleGeminiError(error: unknown): never {
  const errorMessage = error instanceof Error ? error.message : String(error);
  if (isApiKeyError(error)) {
    serverLogger.info('Gemini API key is invalid or not set.');
    throw error;
  }
  serverLogger.error({err: error}, 'Error calling Gemini:');
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? (error as {status?: number}).status
      : undefined;
  if (
    status === 429 ||
    errorMessage.includes('429') ||
    errorMessage.includes('RESOURCE_EXHAUSTED') ||
    errorMessage.includes('quota')
  ) {
    throw new Error(
      'The AI service has exceeded its quota limit. Please try again later.',
    );
  }
  throw new Error(
    'Failed to communicate with the AI service. Please try again.',
  );
}

export interface BatchGeminiOperationOptions {
  priority?: SchedulePriority;
  tenantKey?: string;
  signal?: AbortSignal;
  model?: string;
  thinkingLevel?: ThinkingLevel;
}

export async function batchGeminiOperation<T>(
  books: Array<{id: string; title: string; author: string; synopsis?: string}>,
  prompt: string,
  schema: unknown,
  systemInstruction?: string,
  options?: BatchGeminiOperationOptions,
): Promise<T | null> {
  try {
    const compactBooks = books.map(b => {
      const entry: {
        id: string;
        title: string;
        author: string;
        synopsis?: string;
      } = {
        id: b.id,
        title: b.title,
        author: b.author,
      };
      if (b.synopsis) {
        entry.synopsis = b.synopsis.slice(0, 400);
      }
      return entry;
    });

    const fullPrompt = `${prompt}\n\nBooks to analyze:\n${JSON.stringify(compactBooks)}`;

    const response = await generateContentWithLimiter(
      {
        model: options?.model ?? GEMINI_GENERATIVE_MODEL,
        contents: fullPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: schema,
          thinkingConfig: {
            thinkingLevel: options?.thinkingLevel ?? ThinkingLevel.LOW,
          },
        },
      },
      {
        priority: options?.priority ?? 'BATCH',
        tenantKey: options?.tenantKey,
        signal: options?.signal,
      },
    );

    const text = response.text;
    if (!text) {
      return null;
    }

    try {
      return JSON.parse(text) as T;
    } catch {
      const cleaned = text
        .replace(/```json/gi, '')
        .replace(/```/g, '')
        .trim();
      return JSON.parse(cleaned) as T;
    }
  } catch (err) {
    if (isApiKeyError(err)) {
      serverLogger.info(
        'Batch extraction is pending valid GEMINI_API_KEY configuration.',
      );
      return null;
    }
    handleGeminiError(err);
  }
}
