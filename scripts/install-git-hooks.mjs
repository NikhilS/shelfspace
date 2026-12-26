#!/usr/bin/env node
/**
 * Configures Git to use the repository-tracked .githooks/ directory
 * (pre-commit secret scanning and pre-push compile/lint/test gate). Safe
 * no-op in CI or non-git directories when called with --silent-if-no-git.
 */
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function main() {
  const silentIfNoGit = process.argv.includes('--silent-if-no-git');
  if (process.env.CI === 'true') {
    return;
  }

  const rootDir = process.cwd();
  for (const hookName of ['pre-commit', 'pre-push']) {
    const hookFile = path.join(rootDir, '.githooks', hookName);
    if (fs.existsSync(hookFile)) {
      try {
        fs.chmodSync(hookFile, 0o755);
      } catch {
        // Ignore chmod failures on non-POSIX filesystems
      }
    }
  }

  let insideGit = false;
  try {
    const out = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    insideGit = out.trim() === 'true';
  } catch {
    insideGit = false;
  }

  if (!insideGit) {
    if (!silentIfNoGit) {
      console.log(
        '[hooks:install] No .git directory found yet. Run "npm run hooks:install" right after cloning or running "git init".',
      );
    }
    return;
  }

  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  console.log('[hooks:install] Git core.hooksPath set to .githooks');
}

main();
