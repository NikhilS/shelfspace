/**
 * One-time migration utility to blow away legacy flat `geoMetadata` across all
 * Firestore libraries (`books` and `stagedBooks`), resetting `enrichmentStatus.geo`,
 * `fieldSources.geo`, and `missingFlags` so libraries cleanly backfill from scratch
 * using the 2-stage Gemini Decision 2 hierarchical geo pipeline.
 *
 * Usage:
 *   npx tsx scripts/wipe-legacy-geo-metadata.ts --dry-run
 *   npx tsx scripts/wipe-legacy-geo-metadata.ts --execute
 *   npx tsx scripts/wipe-legacy-geo-metadata.ts --execute --all   # wipes ALL geoMetadata, even v2
 */
import {FieldValue} from 'firebase-admin/firestore';
import {getAdminDb} from '../src/server/services/firebaseAdmin';

const GEO_SKIPPED_PROVIDERS = new Set([
  'gemini',
  'gemini_decision',
  'gemini_decisions',
  'gemini_structured',
]);

function isLegacyOrResettableGeoDoc(
  data: Record<string, unknown>,
  wipeAll: boolean,
): boolean {
  const geo = data.geoMetadata;
  const enrichmentStatus = data.enrichmentStatus as
    Record<string, unknown> | undefined;
  const fieldSources = data.fieldSources as Record<string, unknown> | undefined;

  if (wipeAll) {
    return Boolean(
      geo !== undefined ||
      enrichmentStatus?.geo !== undefined ||
      fieldSources?.geo !== undefined,
    );
  }

  const isLegacyGeo =
    geo !== undefined &&
    geo !== null &&
    (typeof geo !== 'object' ||
      !Array.isArray((geo as {countries?: unknown}).countries));

  const hasOrphanGeoStatus =
    (geo === undefined || geo === null) &&
    (enrichmentStatus?.geo !== undefined || fieldSources?.geo !== undefined);

  return isLegacyGeo || hasOrphanGeoStatus;
}

function filterSkippedProviders(existing: unknown): {
  changed: boolean;
  value: unknown;
} {
  if (!Array.isArray(existing) || existing.length === 0) {
    return {changed: false, value: undefined};
  }
  const remaining = existing.filter(
    (entry): entry is string =>
      typeof entry === 'string' &&
      !GEO_SKIPPED_PROVIDERS.has(entry.trim().toLowerCase()),
  );
  if (remaining.length === existing.length) {
    return {changed: false, value: undefined};
  }
  return {
    changed: true,
    value: remaining.length === 0 ? FieldValue.delete() : remaining,
  };
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const shouldExecute = args.has('--execute');
  const wipeAll = args.has('--all');

  if (!shouldExecute && !args.has('--dry-run')) {
    console.error(
      'Specify either --dry-run (safe inspection) or --execute (apply deletes).',
    );
    process.exit(1);
  }

  const db = getAdminDb();
  const librariesSnap = await db.collection('libraries').get();

  let librariesScanned = 0;
  let booksScanned = 0;
  let booksTargeted = 0;
  let stagedScanned = 0;
  let stagedTargeted = 0;

  const BATCH_LIMIT = 400;
  const serverTs = FieldValue.serverTimestamp();

  for (const libDoc of librariesSnap.docs) {
    librariesScanned += 1;
    const libName = String(libDoc.data()?.name || libDoc.id);
    const booksSnap = await libDoc.ref.collection('books').get();
    booksScanned += booksSnap.size;

    let libBooksTargeted = 0;
    let batch = db.batch();
    let ops = 0;

    for (const bookDoc of booksSnap.docs) {
      const raw = (bookDoc.data() || {}) as Record<string, unknown>;
      if (!isLegacyOrResettableGeoDoc(raw, wipeAll)) {
        continue;
      }
      libBooksTargeted += 1;
      booksTargeted += 1;

      if (shouldExecute) {
        const skippedUpdate = filterSkippedProviders(raw.skippedProviders);
        const updatePayload: Record<string, unknown> = {
          geoMetadata: FieldValue.delete(),
          'enrichmentStatus.geo': FieldValue.delete(),
          'fieldSources.geo': FieldValue.delete(),
          missingFlags: FieldValue.arrayUnion('geo'),
          updatedAt: serverTs,
          ...(skippedUpdate.changed
            ? {skippedProviders: skippedUpdate.value}
            : {}),
        };
        batch.update(bookDoc.ref, updatePayload);
        ops += 1;
        if (ops >= BATCH_LIMIT) {
          await batch.commit();
          batch = db.batch();
          ops = 0;
        }
      }
    }

    const stagedSnap = await libDoc.ref.collection('stagedBooks').get();
    stagedScanned += stagedSnap.size;
    let libStagedTargeted = 0;

    for (const stagedDoc of stagedSnap.docs) {
      const raw = (stagedDoc.data() || {}) as Record<string, unknown>;
      const geo = raw.geoMetadata;
      const shouldWipeStaged = wipeAll
        ? geo !== undefined
        : geo !== undefined &&
          geo !== null &&
          (typeof geo !== 'object' ||
            !Array.isArray((geo as {countries?: unknown}).countries));
      if (!shouldWipeStaged) {
        continue;
      }
      libStagedTargeted += 1;
      stagedTargeted += 1;

      if (shouldExecute) {
        batch.update(stagedDoc.ref, {
          geoMetadata: FieldValue.delete(),
          updatedAt: serverTs,
        });
        ops += 1;
        if (ops >= BATCH_LIMIT) {
          await batch.commit();
          batch = db.batch();
          ops = 0;
        }
      }
    }

    if (shouldExecute && ops > 0) {
      await batch.commit();
    }

    if (shouldExecute && libBooksTargeted > 0) {
      await libDoc.ref.update({updatedAt: serverTs});
    }

    console.log(
      `[library=${libDoc.id} "${libName}"] books=${booksSnap.size} targeted=${libBooksTargeted} | staged=${stagedSnap.size} targeted=${libStagedTargeted}`,
    );
  }

  console.log(
    JSON.stringify(
      {
        mode: shouldExecute ? 'execute' : 'dry-run',
        scope: wipeAll ? 'all-geo' : 'legacy-geo-only',
        librariesScanned,
        booksScanned,
        booksTargeted,
        stagedScanned,
        stagedTargeted,
      },
      null,
      2,
    ),
  );
}

main().catch(err => {
  console.error('Failed to wipe legacy geo metadata:', err);
  process.exit(1);
});
