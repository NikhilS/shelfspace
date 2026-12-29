import crypto from 'node:crypto';
import type {Page} from '@playwright/test';
import {getApps, initializeApp, type App} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {
  getFirestore,
  Timestamp,
  type Firestore,
} from 'firebase-admin/firestore';
import {computeAuthorCanonicalKey} from '../src/lib/authorNormalization';
import {computeBookDedupeKey} from '../src/lib/catalogNormalization';

export const E2E_PROJECT_ID = 'demo-shelfspace';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_HOST;
}
if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
}

const ADMIN_APP_NAME = 'shelfspace-e2e-admin';

function getE2eAdminApp(): App {
  const existing = getApps().find(app => app.name === ADMIN_APP_NAME);
  if (existing) {
    return existing;
  }
  return initializeApp({projectId: E2E_PROJECT_ID}, ADMIN_APP_NAME);
}

export function getE2eDb(): Firestore {
  return getFirestore(getE2eAdminApp());
}

export interface SeedUserOptions {
  uid: string;
  email: string;
  password: string;
  displayName: string;
  role: 'admin' | 'user';
  hasAiPlan?: boolean;
}

export async function resetEmulators(): Promise<void> {
  const firestoreUrl = `http://${FIRESTORE_HOST}/emulator/v1/projects/${E2E_PROJECT_ID}/databases/(default)/documents`;
  const authUrl = `http://${AUTH_HOST}/emulator/v1/projects/${E2E_PROJECT_ID}/accounts`;

  const [fsRes, authRes] = await Promise.all([
    fetch(firestoreUrl, {method: 'DELETE'}),
    fetch(authUrl, {method: 'DELETE'}),
  ]);
  if (!fsRes.ok) {
    throw new Error(
      `Failed to reset Firestore Emulator (${fsRes.status}): ${await fsRes.text()}`,
    );
  }
  if (!authRes.ok) {
    throw new Error(
      `Failed to reset Auth Emulator (${authRes.status}): ${await authRes.text()}`,
    );
  }
}

export async function seedEmulatorUser(
  options: SeedUserOptions,
): Promise<void> {
  const auth = getAuth(getE2eAdminApp());
  const normalizedEmail = options.email.trim().toLowerCase();
  const nowIso = new Date().toISOString();

  await auth.createUser({
    uid: options.uid,
    email: normalizedEmail,
    emailVerified: true,
    password: options.password,
    displayName: options.displayName,
  });

  const db = getE2eDb();
  await Promise.all([
    db.doc(`appSettings/allowlist/users/${normalizedEmail}`).set({
      email: normalizedEmail,
      role: options.role,
      hasAiPlan: options.hasAiPlan ?? options.role === 'admin',
      addedBy: 'e2e-harness@bookish.test',
      addedAt: nowIso,
      updatedAt: nowIso,
    }),
    db.doc(`users/${options.uid}`).set({
      uid: options.uid,
      email: normalizedEmail,
      displayName: options.displayName,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
  ]);
}

export interface SeedLibraryOptions {
  libraryId: string;
  name: string;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  access?: Record<string, 'owner' | 'editor' | 'viewer'>;
  bookCount?: number;
}

export async function seedLibrary(options: SeedLibraryOptions): Promise<void> {
  const db = getE2eDb();
  const nowIso = new Date().toISOString();
  const normalizedOwnerEmail = options.ownerEmail.trim().toLowerCase();
  const accessMap: Record<string, 'owner' | 'editor' | 'viewer'> = {
    [normalizedOwnerEmail]: 'owner',
    ...(options.access ?? {}),
  };
  const collaboratorEmails = Object.keys(accessMap).map(e =>
    e.trim().toLowerCase(),
  );

  await db.doc(`libraries/${options.libraryId}`).set({
    id: options.libraryId,
    name: options.name,
    ownerId: options.ownerId,
    ownerName: options.ownerName,
    access: accessMap,
    collaboratorEmails,
    bookCount: options.bookCount ?? 0,
    pendingStagedCount: 0,
    heroConfig: {
      style: 'studio_poster',
      seed: 42,
      source: 'bundled',
      bundledIndex: 0,
      featured: [],
      renderedAt: nowIso,
    },
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

export interface SeedBookOptions {
  libraryId: string;
  bookId: string;
  title: string;
  author: string;
  addedBy: string;
  isbn?: string;
  primaryGenre?: string;
  subgenres?: string[];
  series?: string;
  pageCount?: number;
  publishedDate?: string;
  synopsis?: string;
  authorBio?: string;
  missingFlags?: string[];
  updatedAt?: string;
}

export async function seedBook(options: SeedBookOptions): Promise<void> {
  const db = getE2eDb();
  const updatedAtTs = options.updatedAt
    ? Timestamp.fromMillis(Date.parse(options.updatedAt))
    : Timestamp.now();
  const cleanIsbn = (options.isbn ?? '').replace(/[^0-9X]/gi, '').toUpperCase();
  const titleLower = options.title.trim().toLowerCase();
  const authorLower = options.author.trim().toLowerCase();
  const authorKey = computeAuthorCanonicalKey(options.author);
  const dedupeKey =
    computeBookDedupeKey(options.title, options.author) ||
    `${titleLower}::${authorLower}`;

  await db.doc(`libraries/${options.libraryId}/books/${options.bookId}`).set({
    id: options.bookId,
    title: options.title,
    author: options.author,
    ...(authorKey ? {authorKey} : {}),
    ...(options.isbn ? {isbn: options.isbn} : {}),
    ...(cleanIsbn ? {cleanIsbn} : {}),
    dedupeKey,
    searchTokens: [titleLower, authorLower].filter(Boolean),
    ...(options.publishedDate ? {publishedDate: options.publishedDate} : {}),
    ...(typeof options.pageCount === 'number'
      ? {pageCount: options.pageCount}
      : {}),
    ...(options.series ? {series: options.series} : {}),
    ...(options.primaryGenre
      ? {
          primaryGenre: options.primaryGenre,
          primaryGenreLower: options.primaryGenre.toLowerCase(),
        }
      : {}),
    ...(options.subgenres && options.subgenres.length > 0
      ? {subgenres: options.subgenres}
      : {}),
    ...(options.synopsis || options.authorBio
      ? {
          bookDetailsMetadata: {
            ...(options.synopsis ? {hasSynopsis: true} : {}),
            ...(options.authorBio ? {hasAuthorBio: true} : {}),
          },
        }
      : {}),
    missingFlags: options.missingFlags ?? [
      'temporal',
      'geo',
      ...(options.synopsis ? [] : ['synopsis']),
    ],
    format: 'physical',
    addedBy: options.addedBy,
    addedAt: updatedAtTs,
    updatedAt: updatedAtTs,
  });

  if (options.synopsis || options.authorBio) {
    await db
      .doc(`libraries/${options.libraryId}/bookDetails/${options.bookId}`)
      .set({
        ...(options.synopsis ? {synopsis: options.synopsis} : {}),
        ...(options.authorBio ? {authorBio: options.authorBio} : {}),
        updatedAt: new Date().toISOString(),
      });
  }
}

export async function patchBookTemporalMetadata(
  libraryId: string,
  bookId: string,
): Promise<void> {
  const db = getE2eDb();
  const nowIso = new Date().toISOString();
  await db.doc(`libraries/${libraryId}/books/${bookId}`).update({
    temporalMetadata: {
      isNonHistorical: false,
      startYear: 1922,
      endYear: 1922,
      eraName: 'Roaring Twenties',
      rationale: 'Set in Jazz Age Long Island during the summer of 1922.',
      lastSyncedAt: nowIso,
    },
    missingFlags: ['geo', 'synopsis'],
    enrichmentStatus: {
      temporal: 'completed',
      lastAttemptedAt: nowIso,
    },
    updatedAt: Timestamp.now(),
  });
}

export async function seedConstellationTopology(
  libraryId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const db = getE2eDb();
  await db.doc(`libraries/${libraryId}/computed/constellation`).set(payload);
}

export async function countLibraryJobs(libraryId: string): Promise<number> {
  const db = getE2eDb();
  const snap = await db.collection(`libraries/${libraryId}/jobs`).get();
  return snap.size;
}

export interface SeedOauthClientResult {
  clientId: string;
  clientSecret: string;
}

export async function seedOauthClient(options: {
  clientId: string;
  name: string;
  ownerUid: string;
  ownerEmail: string;
  ownerName: string;
  redirectUris: string[];
}): Promise<SeedOauthClientResult> {
  const db = getE2eDb();
  const clientSecret = `bk_cs_${crypto.randomBytes(24).toString('hex')}`;
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(clientSecret, salt, 64).toString('hex');
  const nowIso = new Date().toISOString();

  await db.doc(`oauthClients/${options.clientId}`).set({
    id: options.clientId,
    name: options.name,
    description: 'E2E automated purchase intake application',
    ownerUid: options.ownerUid,
    ownerEmail: options.ownerEmail.trim().toLowerCase(),
    ownerName: options.ownerName,
    clientSecretHash: hash,
    clientSecretSalt: salt,
    secretPrefix: clientSecret.slice(0, 12),
    grantTypes: ['authorization_code', 'client_credentials'],
    redirectUris: options.redirectUris,
    scopes: ['staging:read', 'staging:write'],
    status: 'active',
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  return {clientId: options.clientId, clientSecret};
}

export async function signInViaEmulator(
  page: Page,
  email: string,
  password: string,
  targetPath = '/',
): Promise<void> {
  await page.goto('/login', {waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => {
    const win = window as Window & {__BOOKISH_EMULATOR_SIGN_IN__?: unknown};
    return typeof win.__BOOKISH_EMULATOR_SIGN_IN__ === 'function';
  });

  await page.evaluate(
    async ({userEmail, userPassword}) => {
      const win = window as Window & {
        __BOOKISH_EMULATOR_SIGN_IN__?: (e: string, p: string) => Promise<void>;
      };
      if (!win.__BOOKISH_EMULATOR_SIGN_IN__) {
        throw new Error('Emulator sign-in hook unavailable');
      }
      await win.__BOOKISH_EMULATOR_SIGN_IN__(userEmail, userPassword);
    },
    {userEmail: email, userPassword: password},
  );

  // Wait until authenticated shell mounts (redirecting away from /login)
  await page.waitForFunction(() => window.location.pathname !== '/login', {
    timeout: 20_000,
  });

  if (targetPath !== '/' && page.url() !== targetPath) {
    await page.goto(targetPath, {waitUntil: 'domcontentloaded'});
  }
}

export function buildPkcePair(): {codeVerifier: string; codeChallenge: string} {
  const codeVerifier = crypto.randomBytes(48).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');
  return {codeVerifier, codeChallenge};
}
