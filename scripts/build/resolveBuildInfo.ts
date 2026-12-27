import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {ClientBuildInfo} from '../../src/lib/buildInfo';

export interface ResolveBuildInfoOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  now?: Date;
}

const SOURCE_SCAN_TARGETS = [
  'src',
  'public',
  'index.html',
  'server.ts',
  'package.json',
];

function runGit(
  args: string[],
  cwd: string,
  options?: {preserveLeadingSpace?: boolean},
): string | null {
  try {
    const out = execFileSync('git', args, {
      cwd,
      encoding: 'utf-8',
      timeout: 2_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return options?.preserveLeadingSpace ? out.trimEnd() : out.trim();
  } catch {
    return null;
  }
}

function parseIsoMs(iso: string | null | undefined): number {
  if (!iso) {
    return 0;
  }
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function getLatestMtimeMs(targetPath: string, depth = 0): number {
  if (depth > 8 || !fs.existsSync(targetPath)) {
    return 0;
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(targetPath);
  } catch {
    return 0;
  }
  if (stat.isFile()) {
    return stat.mtimeMs;
  }
  if (!stat.isDirectory()) {
    return 0;
  }
  let latest = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(targetPath, {withFileTypes: true});
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (
      entry.name === '.git' ||
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === 'build'
    ) {
      continue;
    }
    const childLatest = getLatestMtimeMs(
      path.join(targetPath, entry.name),
      depth + 1,
    );
    if (childLatest > latest) {
      latest = childLatest;
    }
  }
  return latest;
}

function getDirtyPathsLatestMtimeMs(
  porcelainOutput: string,
  cwd: string,
): number {
  let latest = 0;
  for (const rawLine of porcelainOutput.split('\n')) {
    if (rawLine.length < 4) {
      continue;
    }
    let relPath = rawLine.slice(3).trim();
    if (relPath.includes(' -> ')) {
      relPath = relPath.split(' -> ').pop()?.trim() ?? relPath;
    }
    if (relPath.startsWith('"') && relPath.endsWith('"')) {
      relPath = relPath.slice(1, -1);
    }
    if (!relPath) {
      continue;
    }
    const fullPath = path.resolve(cwd, relPath);
    const mtime = getLatestMtimeMs(fullPath);
    if (mtime > latest) {
      latest = mtime;
    }
  }
  return latest;
}

function getWorkspaceLatestSourceMtimeMs(cwd: string): number {
  let latest = 0;
  for (const rel of SOURCE_SCAN_TARGETS) {
    const candidate = getLatestMtimeMs(path.join(cwd, rel));
    if (candidate > latest) {
      latest = candidate;
    }
  }
  return latest;
}

/**
 * Resolves build-time git commit metadata and the timestamp of the last change
 * for injection into the Diagnostics HUD via Vite's `define`.
 *
 * Precedence:
 *   1. Local `.git` repository (`HEAD` commit + committer date; if dirty, max of `HEAD` and modified file mtimes).
 *   2. CI/Docker environment overrides (`GIT_COMMIT_SHA`, `COMMIT_SHA`, `GITHUB_SHA`, `GIT_COMMIT_TIMESTAMP`).
 *   3. Filesystem latest source file mtime (falling back to build time).
 */
export function resolveBuildInfo(
  options: ResolveBuildInfoOptions = {},
): ClientBuildInfo {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const builtAtIso = (options.now ?? new Date()).toISOString();

  const insideWorkTree = runGit(['rev-parse', '--is-inside-work-tree'], cwd);
  if (insideWorkTree === 'true') {
    const commitFull = runGit(['rev-parse', 'HEAD'], cwd);
    const commitShort = runGit(['rev-parse', '--short', 'HEAD'], cwd);
    const headCommitIso = runGit(['show', '-s', '--format=%cI', 'HEAD'], cwd);
    const porcelain =
      runGit(['--no-optional-locks', 'status', '--porcelain'], cwd, {
        preserveLeadingSpace: true,
      }) ?? '';
    const isDirty = porcelain.length > 0;

    let lastChangedMs = parseIsoMs(headCommitIso);
    if (isDirty) {
      const dirtyLatestMs = getDirtyPathsLatestMtimeMs(porcelain, cwd);
      if (dirtyLatestMs > lastChangedMs) {
        lastChangedMs = dirtyLatestMs;
      }
    }

    const lastChangedAtIso =
      lastChangedMs > 0 ? new Date(lastChangedMs).toISOString() : builtAtIso;

    return {
      commitShort: commitShort || (commitFull ? commitFull.slice(0, 7) : null),
      commitFull: commitFull || null,
      isDirty,
      lastChangedAtIso,
      builtAtIso,
      source: 'git',
    };
  }

  const envSha = (
    env.GIT_COMMIT_SHA ||
    env.COMMIT_SHA ||
    env.GITHUB_SHA ||
    ''
  ).trim();
  const envTimestampMs = parseIsoMs(env.GIT_COMMIT_TIMESTAMP);
  const fsLatestMs = getWorkspaceLatestSourceMtimeMs(cwd);
  const resolvedMs = envTimestampMs || fsLatestMs;
  const lastChangedAtIso =
    resolvedMs > 0 ? new Date(resolvedMs).toISOString() : builtAtIso;

  if (envSha) {
    return {
      commitShort: envSha.slice(0, 7),
      commitFull: envSha,
      isDirty: false,
      lastChangedAtIso,
      builtAtIso,
      source: 'env',
    };
  }

  return {
    commitShort: null,
    commitFull: null,
    isDirty: false,
    lastChangedAtIso,
    builtAtIso,
    source: 'filesystem',
  };
}
