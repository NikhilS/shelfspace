// @vitest-environment node
import {afterEach, describe, expect, it} from 'vitest';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {resolveBuildInfo} from './resolveBuildInfo';

describe('resolveBuildInfo', () => {
  const tempDirs: string[] = [];

  function isolatedGitEnv(
    extra: Record<string, string> = {},
  ): NodeJS.ProcessEnv {
    const env = {...process.env, ...extra};
    delete env.GIT_DIR;
    delete env.GIT_WORK_TREE;
    delete env.GIT_INDEX_FILE;
    delete env.GIT_PREFIX;
    delete env.GIT_COMMON_DIR;
    return env;
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });

  it('reads commit hash and committer timestamp from a clean git repository', () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'shelfspace-git-'));
    tempDirs.push(tmpRepo);

    const gitOpts = {
      cwd: tmpRepo,
      stdio: 'ignore' as const,
      env: isolatedGitEnv(),
    };
    execFileSync('git', ['init'], gitOpts);
    execFileSync('git', ['config', 'user.email', 'test@example.com'], gitOpts);
    execFileSync('git', ['config', 'user.name', 'Test User'], gitOpts);

    fs.writeFileSync(path.join(tmpRepo, 'README.md'), 'hello\n', 'utf-8');
    execFileSync('git', ['add', 'README.md'], gitOpts);
    execFileSync('git', ['commit', '-m', 'Initial commit'], {
      cwd: tmpRepo,
      stdio: 'ignore',
      env: isolatedGitEnv({
        GIT_AUTHOR_DATE: '2026-06-15T14:30:00Z',
        GIT_COMMITTER_DATE: '2026-06-15T14:30:00Z',
      }),
    });

    const info = resolveBuildInfo({cwd: tmpRepo, env: {}});
    expect(info.source).toBe('git');
    expect(info.commitShort).toMatch(/^[0-9a-f]{7,}$/);
    expect(info.commitFull).toMatch(/^[0-9a-f]{40}$/);
    expect(info.isDirty).toBe(false);
    expect(info.lastChangedAtIso).toBe('2026-06-15T14:30:00.000Z');
  });

  it('marks dirty worktrees and advances lastChangedAtIso to the modified file timestamp', () => {
    const tmpRepo = fs.mkdtempSync(
      path.join(os.tmpdir(), 'shelfspace-git-dirty-'),
    );
    tempDirs.push(tmpRepo);

    const gitOpts = {
      cwd: tmpRepo,
      stdio: 'ignore' as const,
      env: isolatedGitEnv(),
    };
    execFileSync('git', ['init'], gitOpts);
    execFileSync('git', ['config', 'user.email', 'test@example.com'], gitOpts);
    execFileSync('git', ['config', 'user.name', 'Test User'], gitOpts);

    const filePath = path.join(tmpRepo, 'app.ts');
    fs.writeFileSync(filePath, 'export const v = 1;\n', 'utf-8');
    execFileSync('git', ['add', 'app.ts'], gitOpts);
    execFileSync('git', ['commit', '-m', 'Base commit'], {
      cwd: tmpRepo,
      stdio: 'ignore',
      env: isolatedGitEnv({
        GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
        GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
      }),
    });

    fs.writeFileSync(filePath, 'export const v = 2;\n', 'utf-8');
    const modifiedDate = new Date('2026-08-20T18:45:00.000Z');
    fs.utimesSync(filePath, modifiedDate, modifiedDate);

    const info = resolveBuildInfo({cwd: tmpRepo, env: {}});
    expect(info.source).toBe('git');
    expect(info.isDirty).toBe(true);
    expect(info.lastChangedAtIso).toBe('2026-08-20T18:45:00.000Z');
  });

  it('falls back cleanly outside git using CI env vars or latest source file mtime', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelfspace-nogit-'));
    tempDirs.push(tmpDir);
    fs.mkdirSync(path.join(tmpDir, 'src'), {recursive: true});
    const srcFile = path.join(tmpDir, 'src', 'index.ts');
    fs.writeFileSync(srcFile, 'export const ok = true;\n', 'utf-8');
    const fileDate = new Date('2026-09-10T10:15:00.000Z');
    fs.utimesSync(srcFile, fileDate, fileDate);

    const fsOnly = resolveBuildInfo({cwd: tmpDir, env: {}});
    expect(fsOnly.source).toBe('filesystem');
    expect(fsOnly.commitShort).toBeNull();
    expect(fsOnly.commitFull).toBeNull();
    expect(fsOnly.isDirty).toBe(false);
    expect(fsOnly.lastChangedAtIso).toBe('2026-09-10T10:15:00.000Z');

    const withEnv = resolveBuildInfo({
      cwd: tmpDir,
      env: {
        GITHUB_SHA: 'abcdef1234567890abcdef1234567890abcdef12',
        GIT_COMMIT_TIMESTAMP: '2026-09-11T12:00:00.000Z',
      },
    });
    expect(withEnv.source).toBe('env');
    expect(withEnv.commitShort).toBe('abcdef1');
    expect(withEnv.lastChangedAtIso).toBe('2026-09-11T12:00:00.000Z');
  });
});
