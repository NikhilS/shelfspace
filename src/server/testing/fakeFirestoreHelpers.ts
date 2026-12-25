/**
 * @fileoverview Pure path, FieldValue sentinel, cloning, and query-predicate helpers
 * for the spec-compliant in-memory FakeFirestore test engine.
 */

export interface FakeTimestamp {
  seconds: number;
  nanoseconds: number;
  toDate: () => Date;
  toMillis: () => number;
}

export function createFakeTimestamp(
  ms = Date.now(),
  exactParts?: {seconds: number; nanoseconds: number},
): FakeTimestamp {
  const seconds = exactParts ? exactParts.seconds : Math.floor(ms / 1000);
  const nanoseconds = exactParts
    ? exactParts.nanoseconds
    : (ms % 1000) * 1_000_000;
  const computedMs = exactParts
    ? exactParts.seconds * 1000 + Math.floor(exactParts.nanoseconds / 1_000_000)
    : ms;
  return {
    seconds,
    nanoseconds,
    toDate: () => new Date(computedMs),
    toMillis: () => computedMs,
  };
}

export type WhereOp =
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | 'in'
  | 'array-contains'
  | 'array-contains-any';

export interface WhereClause {
  segments: string[];
  op: WhereOp;
  value: unknown;
}

export interface OrderByClause {
  segments: string[];
  direction: 'asc' | 'desc';
}

export interface QueryOptions {
  wheres: WhereClause[];
  orderBys: OrderByClause[];
  limitCount?: number;
  startAfterValues?: unknown[];
  selectedFields?: string[][];
  isCollectionGroup?: boolean;
}

export function normalizePath(rawPath: string): string {
  return rawPath
    .split('/')
    .map(part => part.trim())
    .filter(Boolean)
    .join('/');
}

export function getCollectionPathFromDocPath(docPath: string): string {
  const parts = docPath.split('/');
  return parts.slice(0, -1).join('/');
}

export function getCollectionIdFromDocPath(docPath: string): string {
  const parts = docPath.split('/');
  return parts.length >= 2 ? parts[parts.length - 2] : '';
}

export function getParentDocPathFromCollectionPath(
  collectionPath: string,
): string | null {
  const parts = collectionPath.split('/').filter(Boolean);
  if (parts.length < 3) {
    return null;
  }
  return parts.slice(0, -1).join('/');
}

export function getDocIdFromPath(docPath: string): string {
  const parts = docPath.split('/');
  return parts[parts.length - 1] || '';
}

export function extractFieldSegments(fieldOrPath: unknown): string[] {
  if (typeof fieldOrPath === 'string') {
    if (fieldOrPath === '__name__') {
      return ['__name__'];
    }
    return fieldOrPath.split('.').filter(Boolean);
  }
  if (fieldOrPath && typeof fieldOrPath === 'object') {
    const obj = fieldOrPath as {
      segments?: unknown;
      _segments?: unknown;
      formattedName?: unknown;
    };
    if (Array.isArray(obj.segments)) {
      return obj.segments.map(String);
    }
    if (Array.isArray(obj._segments)) {
      return obj._segments.map(String);
    }
    if (typeof obj.formattedName === 'string') {
      return [obj.formattedName];
    }
  }
  return [String(fieldOrPath)];
}

export function cloneValue<Val>(value: Val): Val {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return new Date(value.getTime()) as unknown as Val;
  }
  if (
    typeof (value as {toDate?: unknown}).toDate === 'function' &&
    typeof (value as {toMillis?: unknown}).toMillis === 'function'
  ) {
    const tsLike = value as unknown as {
      toMillis: () => number;
      seconds?: unknown;
      nanoseconds?: unknown;
    };
    const ms = tsLike.toMillis();
    if (
      typeof tsLike.seconds === 'number' &&
      typeof tsLike.nanoseconds === 'number'
    ) {
      return createFakeTimestamp(ms, {
        seconds: tsLike.seconds,
        nanoseconds: tsLike.nanoseconds,
      }) as unknown as Val;
    }
    return createFakeTimestamp(ms) as unknown as Val;
  }
  if (Array.isArray(value)) {
    return (value as unknown[]).map((item: unknown) =>
      cloneValue(item),
    ) as unknown as Val;
  }
  const copy: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry !== undefined) {
      copy[key] = cloneValue(entry);
    }
  }
  return copy as unknown as Val;
}

interface DetectedSentinel {
  kind:
    'serverTimestamp' | 'delete' | 'increment' | 'arrayUnion' | 'arrayRemove';
  operand?: number;
  elements?: unknown[];
}

function detectFieldValueSentinel(value: unknown): DetectedSentinel | null {
  if (typeof value === 'string') {
    if (
      value === 'MOCK_SERVER_TIMESTAMP' ||
      value === 'SERVER_TIMESTAMP' ||
      value === 'MOCK_TS' ||
      value === 'MOCK_TIMESTAMP'
    ) {
      return {kind: 'serverTimestamp'};
    }
    if (value === 'MOCK_DELETE_FIELD') {
      return {kind: 'delete'};
    }
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  if (value instanceof Date) {
    return null;
  }
  const ctorName =
    (value as {constructor?: {name?: string}}).constructor?.name || '';
  const obj = value as Record<string, unknown>;
  const methodName = typeof obj._methodName === 'string' ? obj._methodName : '';

  if (
    ctorName.includes('ServerTimestamp') ||
    methodName.includes('serverTimestamp') ||
    '_serverTimestamp' in obj
  ) {
    return {kind: 'serverTimestamp'};
  }
  if (
    ctorName.includes('Delete') ||
    methodName.includes('delete') ||
    '_delete' in obj
  ) {
    return {kind: 'delete'};
  }
  if (
    ctorName.includes('NumericIncrement') ||
    methodName.includes('increment') ||
    '_increment' in obj
  ) {
    const operand =
      typeof obj.operand === 'number'
        ? obj.operand
        : typeof obj._increment === 'number'
          ? obj._increment
          : 0;
    return {kind: 'increment', operand};
  }
  if (
    ctorName.includes('ArrayUnion') ||
    methodName.includes('arrayUnion') ||
    '_arrayUnion' in obj
  ) {
    const elements = Array.isArray(obj.elements)
      ? obj.elements
      : Array.isArray(obj._arrayUnion)
        ? obj._arrayUnion
        : [];
    return {kind: 'arrayUnion', elements};
  }
  if (
    ctorName.includes('ArrayRemove') ||
    methodName.includes('arrayRemove') ||
    '_arrayRemove' in obj
  ) {
    const elements = Array.isArray(obj.elements)
      ? obj.elements
      : Array.isArray(obj._arrayRemove)
        ? obj._arrayRemove
        : [];
    return {kind: 'arrayRemove', elements};
  }
  return null;
}

export function getNestedValue(
  docId: string,
  data: Record<string, unknown>,
  segments: string[],
): unknown {
  if (segments.length === 1 && segments[0] === '__name__') {
    return docId;
  }
  let cursor: unknown = data;
  for (const seg of segments) {
    if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[seg];
  }
  return cursor;
}

function applyValueTransform(
  currentValue: unknown,
  incomingValue: unknown,
  mergeSubObjects: boolean,
): {shouldDelete: boolean; value: unknown} {
  const sentinel = detectFieldValueSentinel(incomingValue);
  if (sentinel) {
    if (sentinel.kind === 'delete') {
      return {shouldDelete: true, value: undefined};
    }
    if (sentinel.kind === 'serverTimestamp') {
      return {shouldDelete: false, value: createFakeTimestamp()};
    }
    if (sentinel.kind === 'increment') {
      const base = typeof currentValue === 'number' ? currentValue : 0;
      return {shouldDelete: false, value: base + (sentinel.operand ?? 0)};
    }
    if (sentinel.kind === 'arrayUnion') {
      const base: unknown[] = Array.isArray(currentValue)
        ? [...(currentValue as unknown[])]
        : [];
      for (const el of sentinel.elements || []) {
        if (!base.some(item => item === el)) {
          base.push(cloneValue(el));
        }
      }
      return {shouldDelete: false, value: base};
    }
    if (sentinel.kind === 'arrayRemove') {
      const removeSet = new Set(sentinel.elements || []);
      const base = Array.isArray(currentValue)
        ? currentValue.filter(item => !removeSet.has(item))
        : [];
      return {shouldDelete: false, value: base};
    }
  }

  if (incomingValue === undefined) {
    return {shouldDelete: false, value: currentValue};
  }

  if (
    mergeSubObjects &&
    incomingValue &&
    typeof incomingValue === 'object' &&
    !Array.isArray(incomingValue) &&
    !(incomingValue instanceof Date) &&
    typeof (incomingValue as {toDate?: unknown}).toDate !== 'function' &&
    currentValue &&
    typeof currentValue === 'object' &&
    !Array.isArray(currentValue)
  ) {
    const merged: Record<string, unknown> = cloneValue(
      currentValue as Record<string, unknown>,
    );
    for (const [k, v] of Object.entries(
      incomingValue as Record<string, unknown>,
    )) {
      const child = applyValueTransform(merged[k], v, true);
      if (child.shouldDelete) {
        delete merged[k];
      } else if (child.value !== undefined) {
        merged[k] = child.value;
      }
    }
    return {shouldDelete: false, value: merged};
  }

  if (
    incomingValue &&
    typeof incomingValue === 'object' &&
    !Array.isArray(incomingValue) &&
    !(incomingValue instanceof Date) &&
    typeof (incomingValue as {toDate?: unknown}).toDate !== 'function'
  ) {
    const transformedObj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(
      incomingValue as Record<string, unknown>,
    )) {
      const child = applyValueTransform(undefined, v, false);
      if (!child.shouldDelete && child.value !== undefined) {
        transformedObj[k] = child.value;
      }
    }
    return {shouldDelete: false, value: transformedObj};
  }

  return {shouldDelete: false, value: cloneValue(incomingValue)};
}

export function setBySegments(
  target: Record<string, unknown>,
  segments: string[],
  incomingValue: unknown,
  mergeSubObjects: boolean,
): void {
  if (segments.length === 0) {
    return;
  }
  let cursor = target;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const existing = cursor[seg];
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as Record<string, unknown>;
  }
  const leafKey = segments[segments.length - 1];
  const resolved = applyValueTransform(
    cursor[leafKey],
    incomingValue,
    mergeSubObjects,
  );
  if (resolved.shouldDelete) {
    delete cursor[leafKey];
  } else if (resolved.value !== undefined) {
    cursor[leafKey] = resolved.value;
  }
}

type FirestoreValueKind =
  'null' | 'boolean' | 'number' | 'timestamp' | 'string' | 'other';

const FIRESTORE_KIND_RANK: Record<FirestoreValueKind, number> = {
  null: 0,
  boolean: 1,
  number: 2,
  timestamp: 3,
  string: 4,
  other: 5,
};

interface TypedComparableValue {
  kind: FirestoreValueKind;
  value: string | number | bigint | boolean | null;
}

function toTypedComparable(val: unknown): TypedComparableValue {
  if (val === undefined || val === null) {
    return {kind: 'null', value: null};
  }
  if (typeof val === 'boolean') {
    return {kind: 'boolean', value: val};
  }
  if (typeof val === 'number') {
    return {kind: 'number', value: val};
  }
  if (val instanceof Date) {
    return {kind: 'timestamp', value: BigInt(val.getTime()) * 1_000_000n};
  }
  if (typeof val === 'object') {
    const tsObj = val as {
      seconds?: unknown;
      nanoseconds?: unknown;
      _seconds?: unknown;
      _nanoseconds?: unknown;
      toMillis?: unknown;
      toDate?: unknown;
    };
    const secs =
      typeof tsObj.seconds === 'number'
        ? tsObj.seconds
        : typeof tsObj._seconds === 'number'
          ? tsObj._seconds
          : undefined;
    const nanos =
      typeof tsObj.nanoseconds === 'number'
        ? tsObj.nanoseconds
        : typeof tsObj._nanoseconds === 'number'
          ? tsObj._nanoseconds
          : 0;
    if (secs !== undefined) {
      return {
        kind: 'timestamp',
        value:
          BigInt(Math.trunc(secs)) * 1_000_000_000n + BigInt(Math.trunc(nanos)),
      };
    }
    if (typeof tsObj.toMillis === 'function') {
      return {
        kind: 'timestamp',
        value:
          BigInt(Math.trunc((tsObj.toMillis as () => number)())) * 1_000_000n,
      };
    }
    if (typeof tsObj.toDate === 'function') {
      return {
        kind: 'timestamp',
        value:
          BigInt(Math.trunc((tsObj.toDate as () => Date)().getTime())) *
          1_000_000n,
      };
    }
  }
  if (typeof val === 'string') {
    return {kind: 'string', value: val};
  }
  return {kind: 'other', value: JSON.stringify(val)};
}

function areSameTypedValue(
  left: TypedComparableValue,
  right: TypedComparableValue,
): boolean {
  return left.kind === right.kind && left.value === right.value;
}

export function comparePrimitives(leftRaw: unknown, rightRaw: unknown): number {
  const left = toTypedComparable(leftRaw);
  const right = toTypedComparable(rightRaw);
  if (left.kind !== right.kind) {
    return FIRESTORE_KIND_RANK[left.kind] - FIRESTORE_KIND_RANK[right.kind];
  }
  if (left.value === right.value) {
    return 0;
  }
  if (left.value === null) {
    return -1;
  }
  if (right.value === null) {
    return 1;
  }
  if (typeof left.value === 'number' && typeof right.value === 'number') {
    return left.value < right.value ? -1 : 1;
  }
  if (typeof left.value === 'bigint' && typeof right.value === 'bigint') {
    return left.value < right.value ? -1 : 1;
  }
  if (typeof left.value === 'boolean' && typeof right.value === 'boolean') {
    return left.value ? 1 : -1;
  }
  const leftStr = String(left.value);
  const rightStr = String(right.value);
  return leftStr < rightStr ? -1 : leftStr > rightStr ? 1 : 0;
}

function compareSameKindForRange(
  leftRaw: unknown,
  rightRaw: unknown,
): number | null {
  const left = toTypedComparable(leftRaw);
  const right = toTypedComparable(rightRaw);
  // Real Cloud Firestore range queries (<, <=, >, >=) never match across disjoint value types
  // (e.g. a string ISO timestamp never matches where('updatedAt', '>', Timestamp)).
  if (left.kind !== right.kind || left.kind === 'null') {
    return null;
  }
  return comparePrimitives(leftRaw, rightRaw);
}

export function matchesWhereClause(
  docId: string,
  data: Record<string, unknown>,
  clause: WhereClause,
): boolean {
  const fieldVal = getNestedValue(docId, data, clause.segments);
  const targetVal = clause.value;

  switch (clause.op) {
    case '==':
      if (fieldVal === undefined) {
        return targetVal === null || targetVal === undefined;
      }
      return areSameTypedValue(
        toTypedComparable(fieldVal),
        toTypedComparable(targetVal),
      );
    case '!=':
      return !areSameTypedValue(
        toTypedComparable(fieldVal),
        toTypedComparable(targetVal),
      );
    case '<': {
      const cmp = compareSameKindForRange(fieldVal, targetVal);
      return cmp !== null && cmp < 0;
    }
    case '<=': {
      const cmp = compareSameKindForRange(fieldVal, targetVal);
      return cmp !== null && cmp <= 0;
    }
    case '>': {
      const cmp = compareSameKindForRange(fieldVal, targetVal);
      return cmp !== null && cmp > 0;
    }
    case '>=': {
      const cmp = compareSameKindForRange(fieldVal, targetVal);
      return cmp !== null && cmp >= 0;
    }
    case 'in': {
      if (!Array.isArray(targetVal)) {
        return false;
      }
      const typedField = toTypedComparable(fieldVal);
      return targetVal.some(item =>
        areSameTypedValue(toTypedComparable(item), typedField),
      );
    }
    case 'array-contains': {
      if (!Array.isArray(fieldVal)) {
        return false;
      }
      const typedTarget = toTypedComparable(targetVal);
      return fieldVal.some(item =>
        areSameTypedValue(toTypedComparable(item), typedTarget),
      );
    }
    case 'array-contains-any': {
      if (!Array.isArray(fieldVal) || !Array.isArray(targetVal)) {
        return false;
      }
      const targets = targetVal.map(item => toTypedComparable(item));
      return fieldVal.some(item => {
        const typedItem = toTypedComparable(item);
        return targets.some(target => areSameTypedValue(typedItem, target));
      });
    }
    default:
      return false;
  }
}

export function normalizeUpdateArgs(
  dataOrField: unknown,
  moreFieldsAndValues: unknown[],
): Record<string, unknown> {
  if (
    moreFieldsAndValues.length === 0 &&
    dataOrField &&
    typeof dataOrField === 'object' &&
    !Array.isArray(dataOrField) &&
    !('segments' in (dataOrField as Record<string, unknown>)) &&
    !('_segments' in (dataOrField as Record<string, unknown>))
  ) {
    return dataOrField as Record<string, unknown>;
  }
  const updateObj: Record<string, unknown> = {};
  const pairs: unknown[] = [dataOrField, ...moreFieldsAndValues];
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const segs = extractFieldSegments(pairs[i]);
    updateObj[segs.join('.')] = pairs[i + 1];
  }
  return updateObj;
}
