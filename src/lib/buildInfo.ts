export interface ClientBuildInfo {
  commitShort: string | null;
  commitFull: string | null;
  isDirty: boolean;
  lastChangedAtIso: string;
  builtAtIso: string;
  source: 'git' | 'env' | 'filesystem';
}

declare const __BOOKISH_BUILD_INFO__: ClientBuildInfo | undefined;

const FALLBACK_BUILD_INFO: ClientBuildInfo = {
  commitShort: null,
  commitFull: null,
  isDirty: false,
  lastChangedAtIso: '',
  builtAtIso: '',
  source: 'filesystem',
};

/**
 * Returns the build-time commit and last-change metadata injected by Vite (`__BOOKISH_BUILD_INFO__`),
 * with a safe fallback when running in environments where the define is absent.
 */
export function getClientBuildInfo(): ClientBuildInfo {
  if (
    typeof __BOOKISH_BUILD_INFO__ !== 'undefined' &&
    __BOOKISH_BUILD_INFO__ !== null &&
    typeof __BOOKISH_BUILD_INFO__ === 'object'
  ) {
    return __BOOKISH_BUILD_INFO__;
  }
  return FALLBACK_BUILD_INFO;
}

export function formatBuildCommitLabel(info: ClientBuildInfo): string | null {
  if (!info.commitShort) {
    return null;
  }
  return info.isDirty ? `${info.commitShort}*` : info.commitShort;
}

/**
 * Formats an ISO-8601 build or commit timestamp into a compact, readable local date/time string.
 */
export function formatBuildTimestamp(iso: string | undefined): string {
  if (!iso) {
    return 'Unknown';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}
