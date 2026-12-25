#!/usr/bin/env node
/**
 * Zero-dependency secret & credential hygiene scanner for book(ish) / shelfspace.
 *
 * Modes:
 *   node scripts/secret-scan.mjs              Scan committable repository files
 *   node scripts/secret-scan.mjs --staged     Scan git-staged files (pre-commit hook)
 *   node scripts/secret-scan.mjs --check-dist Scan built client dist/ assets for leaked server secrets
 *
 * Never prints raw secret values to stdout/stderr.
 */
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SERVER_ONLY_ENV_KEYS = [
  'GEMINI_API_KEY',
  'BOOKS_API_KEY',
  'HARDCOVER_API_KEY',
  'PRH_API_KEY',
  'GOOGLE_MAPS_API_KEY',
  'FIREBASE_SERVICE_ACCOUNT_KEY',
];

const ALL_LOCAL_ENV_KEYS = [
  ...SERVER_ONLY_ENV_KEYS,
  'VITE_GOOGLE_MAPS_API_KEY',
];

const SKIP_WALK_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'dev-dist',
  'coverage',
  'playwright-report',
  'test-results',
  '.antigravity',
  '.aistudio',
  '.secrets',
]);

const SKIP_BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.pdf',
  '.zip',
  '.gz',
  '.tar',
  '.mp3',
  '.mp4',
  '.mov',
]);

const SKIP_LOCKFILES = new Set(['package-lock.json', 'bun.lock']);

const FORBIDDEN_FILE_PATTERNS = [
  {
    id: 'forbidden-env-file',
    test: rel => {
      const base = path.posix.basename(rel);
      return base.startsWith('.env') && base !== '.env.example';
    },
    reason: 'Local .env files must never be committed (only .env.example).',
  },
  {
    id: 'forbidden-agent-dir',
    test: rel =>
      rel === '.antigravity' ||
      rel.startsWith('.antigravity/') ||
      rel === '.aistudio' ||
      rel.startsWith('.aistudio/') ||
      rel === '.secrets' ||
      rel.startsWith('.secrets/'),
    reason:
      'Local agent/IDE/secret directories (.antigravity/, .aistudio/, .secrets/) must never be committed.',
  },
  {
    id: 'forbidden-private-key-file',
    test: rel => {
      const lower = path.posix.basename(rel).toLowerCase();
      return (
        lower.endsWith('.pem') ||
        lower.endsWith('.key') ||
        lower.endsWith('.p12') ||
        lower.endsWith('.pfx') ||
        lower.endsWith('.secret') ||
        lower.endsWith('.secrets')
      );
    },
    reason:
      'Private key, certificate, and secret files must never be committed.',
  },
  {
    id: 'forbidden-credential-json',
    test: rel => {
      const lower = path.posix.basename(rel).toLowerCase();
      return (
        lower.endsWith('.json') &&
        (lower.includes('service-account') ||
          lower.includes('serviceaccount') ||
          lower.includes('firebase-adminsdk') ||
          lower.startsWith('google-services-credentials') ||
          lower.startsWith('credentials') ||
          lower.startsWith('client_secret'))
      );
    },
    reason:
      'Service-account or OAuth credential JSON files must never be committed.',
  },
];

const PLACEHOLDER_TOKEN_REGEX =
  /^(?:MY_[A-Z0-9_]+|PRIVATE_[A-Z0-9_]+_DO_NOT_LEAK|not-json-super-secret-value|private-(?:server-maps|gemini)-secret|mock[-_]|test[-_]|fake[-_]|dummy[-_]|example[-_]|placeholder|changeme|your[-_]|xxx+)/i;

const CONTENT_SECRET_RULES = [
  {
    id: 'private-key-pem',
    description: 'PEM private key header',
    regex: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g,
  },
  {
    id: 'gcp-api-key',
    description: 'Google Cloud / Gemini / Maps API key',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    allowFile: rel => rel === 'firebase-applet-config.json',
  },
  {
    id: 'github-token',
    description: 'GitHub personal access or OAuth token',
    regex:
      /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
  },
  {
    id: 'aws-access-key',
    description: 'AWS Access Key ID',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    id: 'slack-token',
    description: 'Slack API token',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  },
  {
    id: 'stripe-secret-key',
    description: 'Stripe API secret key',
    regex: /\bsk_(?:live|test)_[0-9A-Za-z]{24,}\b/g,
  },
  {
    id: 'ai-provider-secret-key',
    description: 'OpenAI / Anthropic API secret key',
    regex: /\bsk-(?:proj-|ant-api\d+-)[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: 'bookish-oauth-token',
    description: 'book(ish) OAuth access or refresh token',
    regex: /\bbk_(?:at|rt)_[A-Za-z0-9_-]{20,}\b/g,
    allowMatch: match => /^bk_(?:at|rt)_example_/i.test(match),
  },
  {
    id: 'server-env-quoted-secret',
    description: 'Hardcoded quoted server-only API key assignment',
    regex:
      /\b(?:GEMINI_API_KEY|BOOKS_API_KEY|HARDCOVER_API_KEY|PRH_API_KEY|GOOGLE_MAPS_API_KEY|FIREBASE_SERVICE_ACCOUNT_KEY)\s*[:=]\s*['"](?:Bearer\s+)?([A-Za-z0-9_+/{}.-]{16,})['"]/g,
    secretGroup: 1,
    allowFile: rel => rel === '.env.example',
    allowMatch: match => PLACEHOLDER_TOKEN_REGEX.test(match),
  },
  {
    id: 'server-env-dotenv-secret',
    description: 'Hardcoded dotenv/shell server-only API key assignment',
    regex:
      /^\s*(?:export\s+)?(?:GEMINI_API_KEY|BOOKS_API_KEY|HARDCOVER_API_KEY|PRH_API_KEY|GOOGLE_MAPS_API_KEY|FIREBASE_SERVICE_ACCOUNT_KEY)\s*=\s*['"]?(?:Bearer\s+)?([A-Za-z0-9_+/{}.-]{16,})['"]?\s*$/gm,
    secretGroup: 1,
    allowFile: rel => rel === '.env.example',
    allowMatch: match => PLACEHOLDER_TOKEN_REGEX.test(match),
  },
];

function toPosixPath(filePath) {
  return filePath.split(path.sep).join('/');
}

function redactSecret(raw) {
  const cleaned = String(raw || '').replace(/[\r\n]+/g, ' ');
  if (cleaned.length <= 8) {
    return `[REDACTED len=${cleaned.length}]`;
  }
  return `${cleaned.slice(0, 4)}...[REDACTED len=${cleaned.length}]`;
}

function parseDotEnvFile(envFilePath) {
  if (!fs.existsSync(envFilePath)) {
    return {};
  }
  const out = {};
  const lines = fs.readFileSync(envFilePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value) {
      out[key] = value;
    }
  }
  return out;
}

function extractSecretNeedles(envMap, allowedKeys) {
  const needles = [];
  const seen = new Set();

  const addNeedle = (envName, value) => {
    const trimmed = String(value || '').trim();
    if (trimmed.length < 12 || PLACEHOLDER_TOKEN_REGEX.test(trimmed)) {
      return;
    }
    const dedupeKey = `${envName}:${trimmed}`;
    if (seen.has(dedupeKey)) {
      return;
    }
    seen.add(dedupeKey);
    needles.push({envName, needle: trimmed});
  };

  for (const key of allowedKeys) {
    const val = envMap[key];
    if (!val) {
      continue;
    }
    if (key === 'FIREBASE_SERVICE_ACCOUNT_KEY') {
      try {
        const parsed = JSON.parse(val);
        if (parsed && typeof parsed === 'object') {
          if (typeof parsed.private_key_id === 'string') {
            addNeedle(
              'FIREBASE_SERVICE_ACCOUNT_KEY.private_key_id',
              parsed.private_key_id,
            );
          }
          if (typeof parsed.private_key === 'string') {
            const bodyLine = parsed.private_key
              .split(/\r?\n/)
              .find(line => line.length > 30 && !line.includes('BEGIN'));
            if (bodyLine) {
              addNeedle(
                'FIREBASE_SERVICE_ACCOUNT_KEY.private_key',
                bodyLine.slice(0, 32),
              );
            }
          }
        }
      } catch {
        addNeedle(key, val);
      }
    } else {
      addNeedle(key, val);
    }
  }
  return needles;
}

function findLineNumber(content, offset) {
  let line = 1;
  for (let i = 0; i < offset; i++) {
    if (content.charCodeAt(i) === 10) {
      line++;
    }
  }
  return line;
}

function checkForbiddenPath(relPath) {
  const normalized = toPosixPath(relPath).replace(/^\.\//, '');
  for (const rule of FORBIDDEN_FILE_PATTERNS) {
    if (rule.test(normalized)) {
      return {
        file: normalized,
        line: 0,
        ruleId: rule.id,
        detail: rule.reason,
      };
    }
  }
  return null;
}

function scanText(relPath, content, envNeedles, options = {}) {
  const findings = [];
  const normalized = toPosixPath(relPath).replace(/^\.\//, '');

  // Skip binary-like buffers containing null bytes
  if (content.includes('\u0000')) {
    return findings;
  }

  // Service account JSON structural check
  if (
    content.includes('"type"') &&
    /"type"\s*:\s*"service_account"/.test(content) &&
    /"private_key"\s*:\s*"-----BEGIN/.test(content)
  ) {
    findings.push({
      file: normalized,
      line: 1,
      ruleId: 'gcp-service-account-json',
      detail: 'Embedded GCP service account JSON private key detected.',
    });
  }

  // Regex rules
  for (const rule of CONTENT_SECRET_RULES) {
    if (options.isDist && rule.id === 'gcp-api-key') {
      // Client bundle legitimately includes public Firebase web apiKey;
      // server-only Google keys (GEMINI_API_KEY, BOOKS_API_KEY, GOOGLE_MAPS_API_KEY) are checked
      // below via exact envNeedles matching.
      continue;
    }
    if (rule.allowFile && rule.allowFile(normalized)) {
      continue;
    }
    rule.regex.lastIndex = 0;
    let match = rule.regex.exec(content);
    while (match !== null) {
      const secretValue =
        rule.secretGroup !== undefined ? match[rule.secretGroup] : match[0];
      if (!rule.allowMatch || !rule.allowMatch(secretValue)) {
        findings.push({
          file: normalized,
          line: findLineNumber(content, match.index),
          ruleId: rule.id,
          detail: `${rule.description} (${redactSecret(secretValue)})`,
        });
      }
      match = rule.regex.exec(content);
    }
  }

  // Exact match against local .env / process.env secret values (never logged!)
  for (const {envName, needle} of envNeedles) {
    const idx = content.indexOf(needle);
    if (idx !== -1) {
      findings.push({
        file: normalized,
        line: findLineNumber(content, idx),
        ruleId: 'env-secret-value-leak',
        detail: `Live secret value for ${envName} found verbatim in file.`,
      });
    }
  }

  return findings;
}

function isGitRepo(rootDir) {
  try {
    const out = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.trim() === 'true';
  } catch {
    return false;
  }
}

function walkCommittableFiles(rootDir, currentDir = rootDir, out = []) {
  const entries = fs.readdirSync(currentDir, {withFileTypes: true});
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const relPath = toPosixPath(path.relative(rootDir, fullPath));
    if (entry.isDirectory()) {
      if (SKIP_WALK_DIRS.has(entry.name)) {
        continue;
      }
      walkCommittableFiles(rootDir, fullPath, out);
    } else if (entry.isFile()) {
      const base = path.posix.basename(relPath);
      if (base.startsWith('.env') && base !== '.env.example') {
        continue;
      }
      out.push(relPath);
    }
  }
  return out;
}

function listDistClientFiles(distDir, currentDir = distDir, out = []) {
  if (!fs.existsSync(currentDir)) {
    return out;
  }
  const entries = fs.readdirSync(currentDir, {withFileTypes: true});
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const relPath = toPosixPath(path.relative(distDir, fullPath));
    if (entry.isDirectory()) {
      listDistClientFiles(distDir, fullPath, out);
    } else if (entry.isFile()) {
      if (relPath === 'server.cjs' || relPath === 'server.cjs.map') {
        continue;
      }
      out.push({relPath: `dist/${relPath}`, fullPath});
    }
  }
  return out;
}

function shouldSkipContentScan(relPath) {
  const base = path.posix.basename(relPath);
  if (SKIP_LOCKFILES.has(base)) {
    return true;
  }
  const ext = path.posix.extname(relPath).toLowerCase();
  return SKIP_BINARY_EXTENSIONS.has(ext);
}

function parseArgs(argv) {
  const parsed = {
    staged: false,
    checkDist: false,
    rootDir: process.cwd(),
    distDir: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--staged') {
      parsed.staged = true;
    } else if (arg === '--check-dist') {
      parsed.checkDist = true;
    } else if (arg === '--path' && argv[i + 1]) {
      parsed.rootDir = path.resolve(argv[i + 1]);
      i++;
    } else if (arg === '--dist-dir' && argv[i + 1]) {
      parsed.distDir = path.resolve(argv[i + 1]);
      i++;
    }
  }
  return parsed;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dotEnvValues = parseDotEnvFile(path.join(opts.rootDir, '.env'));
  const mergedEnv = {...dotEnvValues, ...process.env};
  const findings = [];

  if (opts.checkDist) {
    const distDir = opts.distDir || path.join(opts.rootDir, 'dist');
    if (!fs.existsSync(distDir)) {
      console.error(
        `[secret-scan] dist directory not found at ${distDir}. Run "npm run build" first.`,
      );
      process.exitCode = 1;
      return;
    }
    const serverNeedles = extractSecretNeedles(mergedEnv, SERVER_ONLY_ENV_KEYS);
    const distFiles = listDistClientFiles(distDir);
    for (const {relPath, fullPath} of distFiles) {
      if (shouldSkipContentScan(relPath)) {
        continue;
      }
      const content = fs.readFileSync(fullPath, 'utf8');
      findings.push(
        ...scanText(relPath, content, serverNeedles, {isDist: true}),
      );
    }

    if (findings.length > 0) {
      console.error(
        `[secret-scan] FAILED: Found ${findings.length} secret exposure(s) in client build output:`,
      );
      for (const f of findings) {
        console.error(`  - ${f.file}:${f.line} [${f.ruleId}] ${f.detail}`);
      }
      process.exitCode = 1;
      return;
    }

    console.log(
      `[secret-scan] OK: Scanned ${distFiles.length} client build file(s) with 0 server secret leaks.`,
    );
    return;
  }

  const envNeedles = extractSecretNeedles(dotEnvValues, ALL_LOCAL_ENV_KEYS);

  if (opts.staged) {
    if (!isGitRepo(opts.rootDir)) {
      console.error(
        '[secret-scan] --staged requires a git repository (no .git directory found).',
      );
      process.exitCode = 1;
      return;
    }
    const rawList = execFileSync(
      'git',
      ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'],
      {cwd: opts.rootDir, encoding: 'utf8'},
    );
    const stagedFiles = rawList.split('\u0000').filter(Boolean);
    for (const relPath of stagedFiles) {
      const forbidden = checkForbiddenPath(relPath);
      if (forbidden) {
        findings.push(forbidden);
        continue;
      }
      if (shouldSkipContentScan(relPath)) {
        continue;
      }
      try {
        const blob = execFileSync('git', ['show', `:${relPath}`], {
          cwd: opts.rootDir,
          encoding: 'utf8',
          maxBuffer: 25 * 1024 * 1024,
        });
        findings.push(...scanText(relPath, blob, envNeedles));
      } catch {
        // Ignore submodules or unreadable binary blobs
      }
    }

    if (findings.length > 0) {
      console.error(
        `[secret-scan] COMMIT BLOCKED: Found ${findings.length} secret/credential issue(s) in staged changes:`,
      );
      for (const f of findings) {
        const loc = f.line > 0 ? `${f.file}:${f.line}` : f.file;
        console.error(`  - ${loc} [${f.ruleId}] ${f.detail}`);
      }
      process.exitCode = 1;
      return;
    }

    console.log(
      `[secret-scan] OK: Staged pre-commit scan passed (${stagedFiles.length} file(s) checked).`,
    );
    return;
  }

  let filesToScan = [];
  if (isGitRepo(opts.rootDir)) {
    const rawTracked = execFileSync(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      {cwd: opts.rootDir, encoding: 'utf8'},
    );
    filesToScan = rawTracked.split('\u0000').filter(Boolean);
  } else {
    filesToScan = walkCommittableFiles(opts.rootDir);
  }

  for (const relPath of filesToScan) {
    const forbidden = checkForbiddenPath(relPath);
    if (forbidden) {
      findings.push(forbidden);
      continue;
    }
    if (shouldSkipContentScan(relPath)) {
      continue;
    }
    const fullPath = path.join(opts.rootDir, relPath);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      continue;
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    findings.push(...scanText(relPath, content, envNeedles));
  }

  if (findings.length > 0) {
    console.error(
      `[secret-scan] FAILED: Found ${findings.length} secret/credential issue(s):`,
    );
    for (const f of findings) {
      const loc = f.line > 0 ? `${f.file}:${f.line}` : f.file;
      console.error(`  - ${loc} [${f.ruleId}] ${f.detail}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `[secret-scan] OK: Scanned ${filesToScan.length} committable file(s) with 0 secret leaks.`,
  );
}

main();
