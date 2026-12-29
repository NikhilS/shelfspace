import {ThinkingLevel, Type} from '@google/genai';
import type {SchedulePriority} from '../scheduler';
import {
  batchGeminiOperation,
  GEMINI_GENERATIVE_MODEL,
  generateContentStreamWithLimiter,
  handleGeminiError,
  isApiKeyError,
} from './client';
import {gateSeriesCandidatesWithDecisions} from './decisionsEnrichment';
import {serverLogger} from '../../logging/logger';

export type BookInsightType =
  'summary' | 'catchup' | 'similar' | 'authorBio' | 'synopsis';

function buildBookInsightsPrompt(
  title: string,
  author: string,
  type: BookInsightType,
): string {
  switch (type) {
    case 'summary':
    case 'synopsis':
      return `Provide a compelling, spoiler-free literary summary of "${title}" by ${author}.
Focus on the core premise, central conflict, primary themes, setting, and narrative tone.
Conclude with what kind of reader would find this work most rewarding. Keep it to 2-3 engaging, well-crafted paragraphs without conversational filler. Format with clean markdown (use ## for subheadings if appropriate).`;
    case 'authorBio':
      return `Provide an authoritative biographical profile of ${author}, focusing on their literary career, artistic philosophy, major themes across their bibliography, and critical recognition or awards.
Highlight the context surrounding "${title}". Keep it to 1-2 focused, elegant paragraphs without introductory or conversational filler.`;
    case 'catchup':
      return `Provide a comprehensive, spoiler-inclusive narrative refresher of "${title}" by ${author} for a reader preparing for a sequel or reread.
Structure chronologically into:
- **Setup & Inciting Incident**
- **Key Plot Developments & Character Arcs**
- **Major Plot Twists & Revelations**
- **Climax & Ending Resolution**
Detail all major twists, character fates, alliances, and the exact ending accurately. Use concise markdown with bullet points for readability.`;
    case 'similar':
    default:
      return `Recommend 3 to 5 real, published books with strong thematic, stylistic, or emotional kinship to "${title}" by ${author} (excluding other volumes in the same series).
For each recommendation, format with:
## [Book Title] by [Author]
**Why It Resonates**: 2-3 sentences detailing the specific points of connection (e.g., world-building, psychological depth, narrative voice, or moral dilemmas).`;
  }
}

// Streams literary book insights chunk-by-chunk from Gemini via generateContentStream,
// invoking onChunk immediately as markdown deltas arrive for <700ms TTFT.
export async function generateBookInsightsStream(
  title: string,
  author: string,
  type: BookInsightType,
  onChunk: (delta: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const prompt = buildBookInsightsPrompt(title, author, type);
  try {
    const stream = await generateContentStreamWithLimiter(
      {
        model: GEMINI_GENERATIVE_MODEL,
        contents: prompt,
        config: {
          systemInstruction:
            'You are an insightful literary scholar, critic, and expert librarian who provides rich, factually accurate, and compelling book analyses.',
          thinkingConfig: {
            thinkingLevel:
              type === 'catchup' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
          },
        },
      },
      {priority: 'INTERACTIVE', signal},
    );

    let fullText = '';
    for await (const chunk of stream) {
      if (signal?.aborted) {
        throw new Error('Aborted');
      }
      const delta = typeof chunk?.text === 'string' ? chunk.text : '';
      if (delta) {
        fullText += delta;
        onChunk(delta);
      }
    }

    if (!fullText) {
      const fallback =
        "I'm sorry, I couldn't generate insights for this book at the moment.";
      onChunk(fallback);
      return fallback;
    }
    return fullText;
  } catch (error: unknown) {
    if (signal?.aborted) {
      throw new Error('Aborted');
    }
    handleGeminiError(error);
  }
}

export async function generateBookSynopsesBatch(
  books: Array<{id: string; title: string; author: string}>,
  options?: {
    priority?: SchedulePriority;
    tenantKey?: string;
    signal?: AbortSignal;
  },
): Promise<Record<string, string>> {
  if (!books || books.length === 0) {
    return {};
  }

  const schema = {
    type: Type.ARRAY,
    description: 'Concise literary synopses for the requested books',
    items: {
      type: Type.OBJECT,
      properties: {
        id: {
          type: Type.STRING,
          description: 'Exact book ID from the input',
        },
        synopsis: {
          type: Type.STRING,
          description:
            'Compelling, spoiler-free 1-2 paragraph literary summary of the book.',
        },
      },
      required: ['id', 'synopsis'],
    },
  };

  const prompt =
    'Provide a compelling, factually accurate, spoiler-free literary summary (1 to 2 concise paragraphs) for each book in the provided list. Preserve the exact input "id" for each book.';

  const res = await batchGeminiOperation<
    Array<{id: string; synopsis?: string}>
  >(
    books,
    prompt,
    schema,
    'You are an insightful literary scholar and librarian who writes accurate, spoiler-free book summaries.',
    {
      ...options,
      model: GEMINI_GENERATIVE_MODEL,
      thinkingLevel: ThinkingLevel.LOW,
    },
  );

  const map: Record<string, string> = {};
  if (Array.isArray(res)) {
    for (const item of res) {
      if (item?.id && item?.synopsis && item.synopsis.trim()) {
        map[item.id] = item.synopsis.trim();
      }
    }
  }
  return map;
}

export async function generateAuthorBiosBatch(
  books: Array<{id: string; title: string; author: string}>,
  options?: {
    priority?: SchedulePriority;
    tenantKey?: string;
    signal?: AbortSignal;
  },
): Promise<Record<string, string>> {
  if (!books || books.length === 0) {
    return {};
  }

  const schema = {
    type: Type.ARRAY,
    description: 'Author biographical profiles for the requested books',
    items: {
      type: Type.OBJECT,
      properties: {
        id: {
          type: Type.STRING,
          description: 'Exact book ID from the input',
        },
        authorBio: {
          type: Type.STRING,
          description:
            'Authoritative 1-2 paragraph biographical profile of the book author.',
        },
      },
      required: ['id', 'authorBio'],
    },
  };

  const prompt =
    'Provide an authoritative, concise 1-2 paragraph biographical profile for the author of each book in the provided list, focusing on their literary career, major themes, and notable works. Preserve the exact input "id" for each book.';

  const res = await batchGeminiOperation<
    Array<{id: string; authorBio?: string}>
  >(
    books,
    prompt,
    schema,
    'You are an insightful literary scholar and biographer.',
    {
      ...options,
      model: GEMINI_GENERATIVE_MODEL,
      thinkingLevel: ThinkingLevel.LOW,
    },
  );

  const map: Record<string, string> = {};
  if (Array.isArray(res)) {
    for (const item of res) {
      if (item?.id && item?.authorBio && item.authorBio.trim()) {
        map[item.id] = item.authorBio.trim();
      }
    }
  }
  return map;
}

export async function extractBookSeriesBatch(
  books: Array<{id: string; title: string; author: string; synopsis?: string}>,
  options?: {
    priority?: SchedulePriority;
    tenantKey?: string;
    signal?: AbortSignal;
    skipStandaloneGate?: boolean;
  },
): Promise<Record<string, string>> {
  if (!books || books.length === 0) {
    return {};
  }

  let seriesCandidates = books;
  if (!options?.skipStandaloneGate) {
    try {
      const candidateIds = await gateSeriesCandidatesWithDecisions(
        books,
        options,
      );
      seriesCandidates = books.filter(b => candidateIds.has(b.id));
    } catch (err) {
      if (isApiKeyError(err)) {
        serverLogger.info(
          'Series standalone gate is pending valid GEMINI_API_KEY configuration.',
        );
        return {};
      }
      handleGeminiError(err);
    }
  }

  if (seriesCandidates.length === 0) {
    return {};
  }

  const schema = {
    type: Type.ARRAY,
    description: 'Series name and book number for books belonging to a series',
    items: {
      type: Type.OBJECT,
      properties: {
        id: {
          type: Type.STRING,
          description: 'Exact book ID from the input',
        },
        isPartOfSeries: {
          type: Type.BOOLEAN,
          description:
            'True ONLY if the book is genuinely part of a named literary series, trilogy, or multi-volume cycle.',
        },
        series: {
          type: Type.STRING,
          description:
            'Formatted series name and volume number (e.g., "Dune Chronicles #1", "The Lord of the Rings #2", "Neapolitan Novels #1"). Empty string if standalone.',
        },
      },
      required: ['id', 'isPartOfSeries'],
    },
  };

  const prompt = `Format the exact canonical series name and volume number for each confirmed series installment below.
Directives:
1. Set "isPartOfSeries: true" and format "series" cleanly as "Series Name #N" (e.g., "Foundation #1", "The Stormlight Archive #2", "Wolf Hall Trilogy #1").
2. If upon closer inspection a book is actually standalone, set "isPartOfSeries: false" and omit "series".
3. Preserve the exact input "id" for each book.`;

  const res = await batchGeminiOperation<
    Array<{id: string; isPartOfSeries?: boolean; series?: string}>
  >(
    seriesCandidates,
    prompt,
    schema,
    'You are a meticulous bibliographer and literary archivist specializing in book series and edition numbering.',
    {
      ...options,
      model: GEMINI_GENERATIVE_MODEL,
      thinkingLevel: ThinkingLevel.MINIMAL,
    },
  );

  const map: Record<string, string> = {};
  if (Array.isArray(res)) {
    for (const item of res) {
      if (
        item?.id &&
        item?.isPartOfSeries &&
        item?.series &&
        item.series.trim()
      ) {
        map[item.id] = item.series.trim();
      }
    }
  }
  return map;
}
