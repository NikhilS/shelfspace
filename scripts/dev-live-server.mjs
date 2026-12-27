import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const WATCHED_DIRS = [
  'src/server',
  'src/schemas',
  'src/constants',
  'src/types',
];
const WATCHED_FILES = ['server.ts', '.env'];
const DEBOUNCE_MS = 150;
const KILL_GRACE_MS = 5_000;

let child = null;
let restartTimer = null;
let pendingRestartReason = null;
let restarting = false;
let shuttingDown = false;
const watchers = [];

function shouldTriggerBackendReload(relativePath) {
  if (!relativePath) {
    return true;
  }
  const normalized = relativePath.replace(/\\/g, '/');
  if (
    normalized.includes('/.git/') ||
    normalized.startsWith('.git/') ||
    normalized.includes('node_modules/') ||
    normalized.endsWith('.tmp') ||
    normalized.endsWith('.swp') ||
    normalized.endsWith('~') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(normalized)
  ) {
    return false;
  }
  return /\.[cm]?[jt]s$/i.test(normalized) || normalized.endsWith('.json');
}

function spawnServer() {
  if (shuttingDown) {
    return;
  }
  const nextChild = spawn(
    process.execPath,
    ['--import', 'tsx', '--env-file-if-exists=.env', 'server.ts'],
    {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_ENV: 'development',
        ENABLE_LIVE_RELOAD: '1',
      },
    },
  );
  child = nextChild;

  nextChild.once('exit', (code, signal) => {
    if (child === nextChild) {
      child = null;
    }
    if (shuttingDown) {
      process.exit(code ?? 0);
    }
    if (restarting) {
      restarting = false;
      const queuedReason = pendingRestartReason;
      pendingRestartReason = null;
      if (queuedReason) {
        console.log(
          `[dev:live] Reloading server after change in ${queuedReason}...`,
        );
      }
      spawnServer();
      return;
    }
    if (code !== 0 && signal !== 'SIGTERM' && signal !== 'SIGINT') {
      console.error(
        `[dev:live] Server exited unexpectedly (code=${String(code)}, signal=${String(signal)}). Waiting for file change to restart...`,
      );
    }
  });
}

function triggerRestart(reason) {
  if (shuttingDown) {
    return;
  }
  if (!child) {
    console.log(`[dev:live] Starting server after change in ${reason}...`);
    spawnServer();
    return;
  }
  if (restarting) {
    pendingRestartReason = reason;
    return;
  }
  restarting = true;
  pendingRestartReason = null;
  console.log(`[dev:live] Reloading server after change in ${reason}...`);
  const target = child;
  target.kill('SIGTERM');
  const forceTimer = setTimeout(() => {
    if (child === target && target.exitCode === null) {
      target.kill('SIGKILL');
    }
  }, KILL_GRACE_MS);
  forceTimer.unref?.();
}

function scheduleRestart(reason) {
  if (shuttingDown) {
    return;
  }
  if (restartTimer) {
    clearTimeout(restartTimer);
  }
  restartTimer = setTimeout(() => {
    restartTimer = null;
    triggerRestart(reason);
  }, DEBOUNCE_MS);
}

function startWatchers() {
  for (const relDir of WATCHED_DIRS) {
    const absDir = path.join(ROOT_DIR, relDir);
    if (!fs.existsSync(absDir)) {
      continue;
    }
    const watcher = fs.watch(absDir, {recursive: true}, (_event, filename) => {
      const name = typeof filename === 'string' ? filename : '';
      if (!shouldTriggerBackendReload(name)) {
        return;
      }
      scheduleRestart(name ? `${relDir}/${name}` : relDir);
    });
    watcher.on('error', err => {
      console.warn(`[dev:live] Watcher error on ${relDir}:`, err.message);
    });
    watchers.push(watcher);
  }

  for (const relFile of WATCHED_FILES) {
    const absFile = path.join(ROOT_DIR, relFile);
    if (!fs.existsSync(absFile)) {
      continue;
    }
    let lastMtimeMs = fs.statSync(absFile).mtimeMs;
    fs.watchFile(absFile, {interval: 500}, curr => {
      if (curr.mtimeMs > 0 && curr.mtimeMs !== lastMtimeMs) {
        lastMtimeMs = curr.mtimeMs;
        scheduleRestart(relFile);
      }
    });
  }
}

function shutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  for (const watcher of watchers) {
    watcher.close();
  }
  for (const relFile of WATCHED_FILES) {
    fs.unwatchFile(path.join(ROOT_DIR, relFile));
  }
  if (!child) {
    process.exit(0);
  }
  const target = child;
  target.kill(signal);
  const forceTimer = setTimeout(() => {
    if (target.exitCode === null) {
      target.kill('SIGKILL');
    }
    process.exit(0);
  }, KILL_GRACE_MS);
  forceTimer.unref?.();
}

process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));

startWatchers();
spawnServer();
