import {GoogleAuth, OAuth2Client} from 'google-auth-library';
import {DEFAULT_CLOUD_TASKS_MAX_RUN_MS} from '../../config/env';
import {firebaseConfig} from '../firebaseAdmin';

export interface CloudTasksConfig {
  queuePath: string;
  targetUrl: string;
  audience: string;
  serviceAccountEmail: string;
  maxRunMs: number;
}

export interface EnrichmentWorkerTaskPayload {
  libraryId: string;
  jobId: string;
  continuationCount?: number;
}

export interface DispatchedCloudTaskResult {
  taskName?: string;
  targetUrl: string;
  payload: EnrichmentWorkerTaskPayload;
}

export interface CloudTasksDispatcher {
  dispatchEnrichmentTask: (
    payload: EnrichmentWorkerTaskPayload,
    config: CloudTasksConfig,
  ) => Promise<DispatchedCloudTaskResult>;
}

export type OidcVerificationResult =
  | {ok: true; email: string; subject?: string}
  | {ok: false; status: 401 | 403 | 503; error: string};

export type CloudTasksOidcVerifier = (
  authHeader: string | undefined,
  env?: NodeJS.ProcessEnv,
) => Promise<OidcVerificationResult>;

const FULL_QUEUE_PATH_REGEX =
  /^projects\/[^/]+\/locations\/[^/]+\/queues\/[^/]+$/;

/**
 * Resolves Mode A Cloud Tasks worker configuration from environment variables.
 * Returns `null` when `CLOUD_TASKS_QUEUE` is unset (Mac Mini / local dev mode),
 * causing `EnrichmentJobCoordinator` to run enrichment waves in-process.
 */
export function getCloudTasksConfig(
  env: NodeJS.ProcessEnv = process.env,
): CloudTasksConfig | null {
  const rawQueue = env.CLOUD_TASKS_QUEUE?.trim();
  if (!rawQueue) {
    return null;
  }

  let queuePath: string;
  if (FULL_QUEUE_PATH_REGEX.test(rawQueue)) {
    queuePath = rawQueue;
  } else {
    const projectId =
      env.CLOUD_TASKS_PROJECT_ID?.trim() ||
      env.FIREBASE_PROJECT_ID?.trim() ||
      firebaseConfig?.projectId;
    const location = env.CLOUD_TASKS_LOCATION?.trim();
    if (!projectId || !location) {
      throw new Error(
        'CLOUD_TASKS_QUEUE is set as a short queue name, but CLOUD_TASKS_PROJECT_ID/FIREBASE_PROJECT_ID or CLOUD_TASKS_LOCATION is missing',
      );
    }
    queuePath = `projects/${projectId}/locations/${location}/queues/${rawQueue}`;
  }

  const baseTarget = (
    env.CLOUD_TASKS_TARGET_URL?.trim() ||
    env.APP_URL?.trim() ||
    ''
  ).replace(/\/+$/, '');
  if (!baseTarget) {
    throw new Error(
      'CLOUD_TASKS_QUEUE is set, but neither CLOUD_TASKS_TARGET_URL nor APP_URL is configured',
    );
  }

  const targetUrl = baseTarget.endsWith(
    '/api/internal/enrichmentJobs:runWorker',
  )
    ? baseTarget
    : `${baseTarget}/api/internal/enrichmentJobs:runWorker`;
  const audience = (
    env.ENRICHMENT_WORKER_AUDIENCE?.trim() ||
    env.CLOUD_TASKS_TARGET_URL?.trim() ||
    env.APP_URL?.trim() ||
    baseTarget
  ).replace(/\/+$/, '');

  const serviceAccountEmail = env.CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL?.trim();
  if (!serviceAccountEmail) {
    throw new Error(
      'CLOUD_TASKS_QUEUE is set, but CLOUD_TASKS_SERVICE_ACCOUNT_EMAIL is missing',
    );
  }

  const parsedMaxRun = Number(env.CLOUD_TASKS_MAX_RUN_MS);
  const maxRunMs =
    Number.isFinite(parsedMaxRun) && parsedMaxRun > 0
      ? Math.floor(parsedMaxRun)
      : DEFAULT_CLOUD_TASKS_MAX_RUN_MS;

  return {
    queuePath,
    targetUrl,
    audience,
    serviceAccountEmail,
    maxRunMs,
  };
}

let cachedGoogleAuth: GoogleAuth | null = null;
let cachedOidcClient: OAuth2Client | null = null;

function getGoogleAuthClient(): GoogleAuth {
  if (!cachedGoogleAuth) {
    cachedGoogleAuth = new GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    });
  }
  return cachedGoogleAuth;
}

function getOidcClient(): OAuth2Client {
  if (!cachedOidcClient) {
    cachedOidcClient = new OAuth2Client();
  }
  return cachedOidcClient;
}

// Default Cloud Tasks REST API v2 dispatcher using Application Default Credentials (ADC).
// Enqueues an OIDC-authenticated HTTP POST task targeting `/api/internal/enrichmentJobs:runWorker`.
export const defaultCloudTasksDispatcher: CloudTasksDispatcher = {
  async dispatchEnrichmentTask(
    payload: EnrichmentWorkerTaskPayload,
    config: CloudTasksConfig,
  ): Promise<DispatchedCloudTaskResult> {
    const authClient = getGoogleAuthClient();
    const accessToken = await authClient.getAccessToken();
    if (!accessToken) {
      throw new Error(
        'Failed to acquire ADC access token for Cloud Tasks dispatch',
      );
    }

    const endpoint = `https://cloudtasks.googleapis.com/v2/${config.queuePath}/tasks`;
    const bodyBase64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString(
      'base64',
    );
    const taskRequest = {
      task: {
        // Cloud Tasks defaults HTTP dispatchDeadline to 600s (10m); raise to 1800s (30m)
        // to give ample headroom over the 20m continuation wave budget.
        dispatchDeadline: '1800s',
        httpRequest: {
          httpMethod: 'POST',
          url: config.targetUrl,
          headers: {
            'Content-Type': 'application/json',
          },
          body: bodyBase64,
          oidcToken: {
            serviceAccountEmail: config.serviceAccountEmail,
            audience: config.audience,
          },
        },
      },
    };

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(taskRequest),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(
        `Cloud Tasks dispatch failed (${response.status}): ${errText.slice(0, 300)}`,
      );
    }

    const created = (await response.json().catch(() => ({}))) as {
      name?: string;
    };
    return {
      taskName: created.name,
      targetUrl: config.targetUrl,
      payload,
    };
  },
};

// Verifies inbound Google-signed OIDC Bearer JWTs sent by Cloud Tasks to
// `POST /api/internal/enrichmentJobs:runWorker`, asserting signature, audience,
// `email_verified === true`, and exact expected service account email.
export async function verifyCloudTasksOidcToken(
  authHeader: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<OidcVerificationResult> {
  let config: CloudTasksConfig | null;
  try {
    config = getCloudTasksConfig(env);
  } catch (err) {
    return {
      ok: false,
      status: 503,
      error:
        err instanceof Error
          ? err.message
          : 'Cloud Tasks worker authentication is misconfigured',
    };
  }

  if (!config) {
    return {
      ok: false,
      status: 503,
      error:
        'Cloud Tasks worker endpoint is disabled (CLOUD_TASKS_QUEUE unset)',
    };
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Missing OIDC Bearer token',
    };
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    return {
      ok: false,
      status: 401,
      error: 'Empty OIDC Bearer token',
    };
  }

  try {
    const allowedAudiences = Array.from(
      new Set([config.audience, config.targetUrl]),
    );
    const ticket = await getOidcClient().verifyIdToken({
      idToken,
      audience: allowedAudiences,
    });
    const payload = ticket.getPayload();
    if (!payload) {
      return {
        ok: false,
        status: 401,
        error: 'OIDC token payload missing',
      };
    }

    const email = (payload.email || '').trim().toLowerCase();
    const expectedEmail = config.serviceAccountEmail.trim().toLowerCase();
    if (payload.email_verified !== true || email !== expectedEmail) {
      return {
        ok: false,
        status: 403,
        error: 'OIDC caller is not authorized to invoke enrichment worker',
      };
    }

    return {
      ok: true,
      email,
      subject: payload.sub,
    };
  } catch (err) {
    return {
      ok: false,
      status: 401,
      error:
        err instanceof Error
          ? `Invalid OIDC token: ${err.message}`
          : 'Invalid OIDC token',
    };
  }
}
