import {z} from 'zod';
import type {
  PublicFirebaseConfigOverrides,
  PublicRuntimeConfig,
} from '../../types';

const optionalTrimmedString = z.preprocess(
  val => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().trim().optional(),
);

const optionalHttpUrl = z.preprocess(
  val => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z
    .string()
    .trim()
    .refine(
      raw => {
        try {
          const parsed = new URL(raw);
          return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          return false;
        }
      },
      {message: 'Must be a valid http:// or https:// URL'},
    )
    .optional(),
);

const optionalPort = z.preprocess(
  val => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.coerce
    .number()
    .int()
    .min(1, 'PORT must be >= 1')
    .max(65535, 'PORT must be <= 65535')
    .optional(),
);

const optionalPositiveInt = z.preprocess(
  val => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.coerce.number().int().positive().optional(),
);

const runtimeEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).optional(),
  ENABLE_LIVE_RELOAD: optionalTrimmedString,
  PORT: optionalPort,
  HOST: optionalTrimmedString,
  K_SERVICE: optionalTrimmedString,
  APP_URL: optionalHttpUrl,
  FIREBASE_PROJECT_ID: optionalTrimmedString,
  FIRESTORE_DATABASE_ID: optionalTrimmedString,
  FIREBASE_STORAGE_BUCKET: optionalTrimmedString,
  FIREBASE_WEB_API_KEY: optionalTrimmedString,
  FIREBASE_AUTH_DOMAIN: optionalTrimmedString,
  FIREBASE_MESSAGING_SENDER_ID: optionalTrimmedString,
  FIREBASE_APP_ID: optionalTrimmedString,
  VITE_GOOGLE_MAPS_API_KEY: optionalTrimmedString,
  FIREBASE_SERVICE_ACCOUNT_KEY: optionalTrimmedString.refine(
    raw => {
      if (!raw) {
        return true;
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        return (
          Boolean(parsed) &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed)
        );
      } catch {
        return false;
      }
    },
    {message: 'FIREBASE_SERVICE_ACCOUNT_KEY must be a valid JSON object'},
  ),
  CLOUD_TASKS_QUEUE: optionalTrimmedString,
  CLOUD_TASKS_LOCATION: optionalTrimmedString,
  CLOUD_TASKS_PROJECT_ID: optionalTrimmedString,
  CLOUD_TASKS_TARGET_URL: optionalHttpUrl,
  CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL: optionalTrimmedString.refine(
    raw => !raw || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw),
    {
      message:
        'CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL must be a valid email address',
    },
  ),
  ENRICHMENT_WORKER_AUDIENCE: optionalHttpUrl,
  CLOUD_TASKS_MAX_RUN_MS: optionalPositiveInt,
  RATE_LIMIT_STORE: z.enum(['memory', 'firestore']).optional(),
  LOG_LEVEL: z
    .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
    .optional(),
  LOG_FORMAT: z.enum(['json', 'pretty']).optional(),
  SENTRY_DSN: optionalHttpUrl,
});

export interface ValidatedRuntimeEnv {
  nodeEnv: 'development' | 'production' | 'test';
  isProd: boolean;
  isCloudRun: boolean;
  enableLiveReload: boolean;
  port: number;
  host: string;
  appUrl?: string;
  firebaseProjectId?: string;
  firestoreDatabaseId?: string;
  firebaseStorageBucket?: string;
  cloudTasksQueue?: string;
  cloudTasksLocation?: string;
  cloudTasksProjectId?: string;
  cloudTasksTargetUrl?: string;
  cloudTasksServiceAccountEmail?: string;
  enrichmentWorkerAudience?: string;
  cloudTasksMaxRunMs: number;
  rateLimitStore: 'memory' | 'firestore';
  logLevel: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal' | 'silent';
  logFormat: 'json' | 'pretty';
}

export const DEFAULT_CLOUD_TASKS_MAX_RUN_MS = 20 * 60 * 1000; // 20 minutes

/**
 * Validates server runtime environment variables at startup without ever logging
 * secret values. Throws a clear Error naming invalid keys when misconfigured.
 */
export function validateRuntimeEnv(
  env: NodeJS.ProcessEnv = process.env,
): ValidatedRuntimeEnv {
  const parsed = runtimeEnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map(issue => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid server environment configuration: ${details}`);
  }

  const data = parsed.data;
  const nodeEnv = data.NODE_ENV ?? 'development';
  const isProd = nodeEnv === 'production';
  const isCloudRun = Boolean(data.K_SERVICE);
  const enableLiveReload =
    !isProd &&
    !isCloudRun &&
    (data.ENABLE_LIVE_RELOAD === '1' || data.ENABLE_LIVE_RELOAD === 'true');
  const port = data.PORT ?? 3000;
  const host = data.HOST ?? (isCloudRun ? '0.0.0.0' : '127.0.0.1');

  if (data.CLOUD_TASKS_QUEUE) {
    const isFullQueuePath =
      /^projects\/[^/]+\/locations\/[^/]+\/queues\/[^/]+$/.test(
        data.CLOUD_TASKS_QUEUE,
      );
    const missing: string[] = [];
    if (!isFullQueuePath && !data.CLOUD_TASKS_LOCATION) {
      missing.push('CLOUD_TASKS_LOCATION');
    }
    if (!data.CLOUD_TASKS_TARGET_URL && !data.APP_URL) {
      missing.push('CLOUD_TASKS_TARGET_URL (or APP_URL)');
    }
    if (!data.CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL) {
      missing.push('CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL');
    }
    if (missing.length > 0) {
      throw new Error(
        `Invalid server environment configuration: CLOUD_TASKS_QUEUE is set, but required variables are missing: ${missing.join(', ')}`,
      );
    }
  }

  return {
    nodeEnv,
    isProd,
    isCloudRun,
    enableLiveReload,
    port,
    host,
    appUrl: data.APP_URL,
    firebaseProjectId: data.FIREBASE_PROJECT_ID,
    firestoreDatabaseId: data.FIRESTORE_DATABASE_ID,
    firebaseStorageBucket: data.FIREBASE_STORAGE_BUCKET,
    cloudTasksQueue: data.CLOUD_TASKS_QUEUE,
    cloudTasksLocation: data.CLOUD_TASKS_LOCATION,
    cloudTasksProjectId: data.CLOUD_TASKS_PROJECT_ID,
    cloudTasksTargetUrl: data.CLOUD_TASKS_TARGET_URL,
    cloudTasksServiceAccountEmail: data.CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL,
    enrichmentWorkerAudience: data.ENRICHMENT_WORKER_AUDIENCE,
    cloudTasksMaxRunMs:
      data.CLOUD_TASKS_MAX_RUN_MS ?? DEFAULT_CLOUD_TASKS_MAX_RUN_MS,
    rateLimitStore: data.RATE_LIMIT_STORE ?? 'memory',
    logLevel: data.LOG_LEVEL ?? (isProd ? 'info' : 'debug'),
    logFormat: data.LOG_FORMAT ?? (isCloudRun || isProd ? 'json' : 'pretty'),
  };
}

/**
 * Extracts ONLY browser-safe public runtime configuration from environment variables.
 * Explicitly excludes private server secrets (`GOOGLE_MAPS_API_KEY`, `GEMINI_API_KEY`,
 * `BOOKS_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_KEY`, `HARDCOVER_API_KEY`, etc.).
 */
export function getPublicRuntimeConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): PublicRuntimeConfig {
  const result: PublicRuntimeConfig = {};

  const firebaseOverrides: PublicFirebaseConfigOverrides = {};
  const apiKey = env.FIREBASE_WEB_API_KEY?.trim();
  const authDomain = env.FIREBASE_AUTH_DOMAIN?.trim();
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  const storageBucket = env.FIREBASE_STORAGE_BUCKET?.trim();
  const messagingSenderId = env.FIREBASE_MESSAGING_SENDER_ID?.trim();
  const appId = env.FIREBASE_APP_ID?.trim();

  if (apiKey) {
    firebaseOverrides.apiKey = apiKey;
  }
  if (authDomain) {
    firebaseOverrides.authDomain = authDomain;
  }
  if (projectId) {
    firebaseOverrides.projectId = projectId;
  }
  if (storageBucket) {
    firebaseOverrides.storageBucket = storageBucket;
  }
  if (messagingSenderId) {
    firebaseOverrides.messagingSenderId = messagingSenderId;
  }
  if (appId) {
    firebaseOverrides.appId = appId;
  }

  if (Object.keys(firebaseOverrides).length > 0) {
    result.firebase = firebaseOverrides;
  }

  const rawAuthEmulatorHost = env.FIREBASE_AUTH_EMULATOR_HOST?.trim();
  if (!env.K_SERVICE?.trim() && rawAuthEmulatorHost) {
    const normalized = rawAuthEmulatorHost.replace(/^https?:\/\//i, '');
    if (
      normalized.startsWith('127.0.0.1:') ||
      normalized.startsWith('localhost:')
    ) {
      result.authEmulatorUrl = `http://${normalized}`;
    }
  }

  return result;
}
