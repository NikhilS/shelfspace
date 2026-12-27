import {globalProviderGovernor} from './globalProviderGovernor';
import {
  ProviderQuotaScheduler,
  type QuotaConfig,
} from './providerQuotaScheduler';

export type UpstreamId =
  | 'apple-books'
  | 'penguin-random-house'
  | 'google-books'
  | 'open-library'
  | 'hardcover'
  | 'inventaire-wikidata'
  | 'longitood-cover'
  | 'library-of-congress'
  | 'wikipedia'
  | 'gemini-structured'
  | 'gemini-embedding'
  | 'gemini-decision';

const UPSTREAM_QUOTA_CONFIGS: Readonly<Record<UpstreamId, QuotaConfig>> = {
  'apple-books': {
    providerId: 'apple-books',
    displayName: 'Apple Books',
    maxConcurrent: 2,
    minSpacingMs: 600,
    maxRequestsPerMinute: 20,
    burstCapacity: 4,
    defaultCooldownMs: 20_000,
    executionPool: 'EXTERNAL_CATALOG',
  },
  'penguin-random-house': {
    providerId: 'penguin-random-house',
    displayName: 'Penguin Random House',
    maxConcurrent: 4,
    minSpacingMs: 150,
    maxRequestsPerMinute: 60,
    burstCapacity: 10,
    defaultCooldownMs: 15_000,
    executionPool: 'EXTERNAL_CATALOG',
  },
  'google-books': {
    providerId: 'google-books',
    displayName: 'Google Books',
    maxConcurrent: 3,
    minSpacingMs: 200,
    maxRequestsPerMinute: 60,
    burstCapacity: 8,
    defaultCooldownMs: 15_000,
    executionPool: 'EXTERNAL_CATALOG',
  },
  'open-library': {
    providerId: 'open-library',
    displayName: 'Open Library',
    maxConcurrent: 3,
    minSpacingMs: 200,
    maxRequestsPerMinute: 60,
    burstCapacity: 6,
    defaultCooldownMs: 12_000,
    executionPool: 'EXTERNAL_CATALOG',
  },
  hardcover: {
    providerId: 'hardcover',
    displayName: 'Hardcover',
    maxConcurrent: 3,
    minSpacingMs: 250,
    maxRequestsPerMinute: 60,
    burstCapacity: 6,
    defaultCooldownMs: 15_000,
    executionPool: 'EXTERNAL_CATALOG',
  },
  'inventaire-wikidata': {
    providerId: 'inventaire-wikidata',
    displayName: 'Inventaire',
    maxConcurrent: 2,
    minSpacingMs: 350,
    maxRequestsPerMinute: 30,
    burstCapacity: 4,
    defaultCooldownMs: 15_000,
    executionPool: 'EXTERNAL_CATALOG',
  },
  'longitood-cover': {
    providerId: 'longitood-cover',
    displayName: 'Longitood',
    maxConcurrent: 2,
    minSpacingMs: 350,
    maxRequestsPerMinute: 30,
    burstCapacity: 4,
    defaultCooldownMs: 15_000,
    executionPool: 'EXTERNAL_CATALOG',
  },
  'library-of-congress': {
    providerId: 'library-of-congress',
    displayName: 'Library of Congress',
    maxConcurrent: 2,
    minSpacingMs: 750,
    maxRequestsPerMinute: 15,
    burstCapacity: 3,
    defaultCooldownMs: 25_000,
    executionPool: 'EXTERNAL_CATALOG',
  },
  wikipedia: {
    providerId: 'wikipedia',
    displayName: 'Wikipedia',
    maxConcurrent: 3,
    minSpacingMs: 200,
    maxRequestsPerMinute: 60,
    burstCapacity: 6,
    defaultCooldownMs: 10_000,
    executionPool: 'EXTERNAL_CATALOG',
  },
  'gemini-structured': {
    providerId: 'gemini-structured',
    displayName: 'Gemini AI',
    maxConcurrent: 4,
    minSpacingMs: 250,
    maxRequestsPerMinute: 60,
    burstCapacity: 8,
    defaultCooldownMs: 10_000,
    maxRetries: 3,
    executionPool: 'GENERATIVE_AI',
  },
  'gemini-embedding': {
    providerId: 'gemini-embedding',
    displayName: 'Gemini Embeddings',
    maxConcurrent: 5,
    minSpacingMs: 150,
    maxRequestsPerMinute: 120,
    burstCapacity: 15,
    defaultCooldownMs: 10_000,
    maxRetries: 3,
    executionPool: 'GENERATIVE_AI',
  },
  'gemini-decision': {
    providerId: 'gemini-decision',
    displayName: 'Gemini Decisions',
    maxConcurrent: 8,
    minSpacingMs: 100,
    maxRequestsPerMinute: 150,
    burstCapacity: 16,
    defaultCooldownMs: 10_000,
    maxRetries: 3,
    executionPool: 'FAST_DECISION',
  },
};

const UPSTREAM_THROTTLERS = new Map<UpstreamId, ProviderQuotaScheduler>();
for (const [id, config] of Object.entries(UPSTREAM_QUOTA_CONFIGS) as Array<
  [UpstreamId, QuotaConfig]
>) {
  const scheduler = new ProviderQuotaScheduler(config);
  globalProviderGovernor.registerScheduler(scheduler);
  UPSTREAM_THROTTLERS.set(id, scheduler);
}

/**
 * Returns the process-global rate-limiter singleton for an external API or API key.
 */
export function getUpstreamThrottler(id: UpstreamId): ProviderQuotaScheduler {
  const found = UPSTREAM_THROTTLERS.get(id);
  if (!found) {
    throw new Error(`Unknown upstream throttler '${id}'.`);
  }
  return found;
}

export function getAllUpstreamThrottlers(): readonly ProviderQuotaScheduler[] {
  return Array.from(UPSTREAM_THROTTLERS.values());
}

export function resetAllUpstreamThrottlersForTesting(): void {
  for (const scheduler of UPSTREAM_THROTTLERS.values()) {
    scheduler.resetForTesting();
  }
}

export const CATALOG_WAVE_1_UPSTREAM_IDS: readonly UpstreamId[] = [
  'apple-books',
  'penguin-random-house',
  'google-books',
  'open-library',
] as const;

export const CATALOG_ALL_UPSTREAM_THROTTLERS: readonly ProviderQuotaScheduler[] =
  [
    getUpstreamThrottler('apple-books'),
    getUpstreamThrottler('penguin-random-house'),
    getUpstreamThrottler('google-books'),
    getUpstreamThrottler('open-library'),
    getUpstreamThrottler('hardcover'),
    getUpstreamThrottler('inventaire-wikidata'),
    getUpstreamThrottler('longitood-cover'),
    getUpstreamThrottler('library-of-congress'),
  ];

export const wikipediaThrottler = getUpstreamThrottler('wikipedia');
export const geminiLimiter = getUpstreamThrottler('gemini-structured');
export const geminiEmbeddingLimiter = getUpstreamThrottler('gemini-embedding');
export const geminiDecisionLimiter = getUpstreamThrottler('gemini-decision');
