import {
  cert,
  getApp,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import {
  getFirestore,
  FieldValue,
  FieldPath,
  Timestamp,
  type Firestore,
} from 'firebase-admin/firestore';
import fs from 'node:fs';
import path from 'node:path';
import {serverLogger} from '../logging/logger';

export interface FirebaseAppletConfig {
  projectId?: string;
  storageBucket?: string;
  firestoreDatabaseId?: string;
  apiKey?: string;
  authDomain?: string;
  appId?: string;
  messagingSenderId?: string;
}

interface RawServiceAccountJson extends ServiceAccount {
  project_id?: string;
}

function loadFirebaseAppletConfig(): FirebaseAppletConfig | null {
  let configPath = path.join(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    configPath = path.join(process.cwd(), '..', 'firebase-applet-config.json');
  }
  if (!fs.existsSync(configPath)) {
    return null;
  }
  const parsed: unknown = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed;
  }
  return null;
}

export const firebaseConfig: FirebaseAppletConfig | null =
  loadFirebaseAppletConfig();

/**
 * Resolves the active Firebase Admin configuration by merging
 * `firebase-applet-config.json` with runtime environment overrides
 * (`FIREBASE_PROJECT_ID`, `FIRESTORE_DATABASE_ID`, `FIREBASE_STORAGE_BUCKET`).
 */
export function getResolvedFirebaseConfig(
  env: NodeJS.ProcessEnv = process.env,
): FirebaseAppletConfig {
  const projectId =
    env.FIREBASE_PROJECT_ID?.trim() || firebaseConfig?.projectId;
  const firestoreDatabaseId =
    env.FIRESTORE_DATABASE_ID?.trim() || firebaseConfig?.firestoreDatabaseId;
  const storageBucket =
    env.FIREBASE_STORAGE_BUCKET?.trim() || firebaseConfig?.storageBucket;
  const apiKey = env.FIREBASE_WEB_API_KEY?.trim() || firebaseConfig?.apiKey;
  const authDomain =
    env.FIREBASE_AUTH_DOMAIN?.trim() || firebaseConfig?.authDomain;
  const appId = env.FIREBASE_APP_ID?.trim() || firebaseConfig?.appId;
  const messagingSenderId =
    env.FIREBASE_MESSAGING_SENDER_ID?.trim() ||
    firebaseConfig?.messagingSenderId;

  return {
    ...(projectId ? {projectId} : {}),
    ...(firestoreDatabaseId ? {firestoreDatabaseId} : {}),
    ...(storageBucket ? {storageBucket} : {}),
    ...(apiKey ? {apiKey} : {}),
    ...(authDomain ? {authDomain} : {}),
    ...(appId ? {appId} : {}),
    ...(messagingSenderId ? {messagingSenderId} : {}),
  };
}

let adminApp: App | null = null;
let adminDb: Firestore | null = null;

export function resetAdminInstancesForTesting(): void {
  adminApp = null;
  adminDb = null;
}

export function getAdminApp(): App {
  if (!adminApp) {
    const resolvedConfig = getResolvedFirebaseConfig();
    if (getApps().length > 0) {
      adminApp = getApp();
    } else {
      const rawServiceAccount =
        process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim();
      if (rawServiceAccount) {
        try {
          const parsedSa: unknown = JSON.parse(rawServiceAccount);
          if (
            parsedSa &&
            typeof parsedSa === 'object' &&
            !Array.isArray(parsedSa)
          ) {
            const serviceAccount = parsedSa as RawServiceAccountJson;
            adminApp = initializeApp({
              credential: cert(serviceAccount),
              projectId:
                resolvedConfig.projectId ||
                serviceAccount.project_id ||
                serviceAccount.projectId,
              storageBucket: resolvedConfig.storageBucket,
            });
          }
        } catch (err) {
          serverLogger.error(
            {err},
            '[firebaseAdmin] Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY JSON:',
          );
        }
      }

      if (!adminApp) {
        if (resolvedConfig.projectId) {
          adminApp = initializeApp({
            projectId: resolvedConfig.projectId,
            storageBucket: resolvedConfig.storageBucket,
          });
        } else {
          adminApp = initializeApp();
        }
      }
    }
  }
  return adminApp;
}

export function getAdminDb(): Firestore {
  if (!adminDb) {
    const app = getAdminApp();
    const resolvedConfig = getResolvedFirebaseConfig();
    const databaseId = resolvedConfig.firestoreDatabaseId;
    if (databaseId && databaseId !== '(default)') {
      adminDb = getFirestore(app, databaseId);
    } else {
      adminDb = getFirestore(app);
    }
    adminDb.settings({ignoreUndefinedProperties: true});
  }
  return adminDb;
}

/**
 * Enhances Firestore Admin SDK PERMISSION_DENIED errors with actionable IAM / Secret instructions.
 */
export function formatFirestoreAdminError(err: unknown): string {
  const errMsg = err instanceof Error ? err.message : String(err);
  if (
    errMsg.includes('PERMISSION_DENIED') ||
    errMsg.includes('Missing or insufficient permissions')
  ) {
    const resolvedConfig = getResolvedFirebaseConfig();
    const projectId = resolvedConfig.projectId || 'your-firebase-project';
    const sandboxSa =
      process.env.AUTHORIZED_SERVICE_ACCOUNT_EMAIL ||
      'ais-sandbox@ais-us-east1-90b1e9b198774347a.iam.gserviceaccount.com';
    return (
      `Firestore Admin SDK permission denied on project '${projectId}'. ` +
      'To enable firebase-admin in AI Studio Dev Mode, either grant "Cloud Datastore User" (roles/datastore.user) ' +
      `to '${sandboxSa}' in GCP IAM (https://console.cloud.google.com/iam-admin/iam?project=${projectId}), ` +
      'or set FIREBASE_SERVICE_ACCOUNT_KEY in the AI Studio Secrets panel.'
    );
  }
  return errMsg;
}

export {FieldValue, FieldPath, Timestamp};
