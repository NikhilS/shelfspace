// @vitest-environment node
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';

const REPO_ROOT = process.cwd();
const SCANNER_PATH = path.join(REPO_ROOT, 'scripts', 'secret-scan.mjs');

interface ScanRunResult {
  exitCode: number;
  output: string;
}

function runSecretScanner(
  args: string[],
  envOverrides?: Record<string, string>,
): ScanRunResult {
  try {
    const stdout = execFileSync(process.execPath, [SCANNER_PATH, ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: {...process.env, ...envOverrides},
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return {exitCode: 0, output: stdout};
  } catch (err: unknown) {
    const procErr = err as {
      status?: number;
      stdout?: string;
      stderr?: string;
    };
    return {
      exitCode: procErr.status ?? 1,
      output: `${procErr.stdout ?? ''}\n${procErr.stderr ?? ''}`,
    };
  }
}

describe('Security Hygiene & Secret Leak Prevention', () => {
  it('excludes .env files, local agent directories, and credential files in .gitignore', () => {
    const gitignore = fs.readFileSync(
      path.join(REPO_ROOT, '.gitignore'),
      'utf8',
    );
    const lines = gitignore
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);

    expect(lines).toContain('.env*');
    expect(lines).toContain('!.env.example');
    expect(lines).toContain('.antigravity/');
    expect(lines).toContain('.aistudio/');
    expect(lines).toContain('*.pem');
    expect(lines).toContain('*.key');
    expect(lines).toContain('*service-account*.json');
    expect(lines).toContain('*-firebase-adminsdk-*.json');
  });

  it('never inlines server-only API keys in vite.config.ts or client vite-env.d.ts', () => {
    const viteConfig = fs.readFileSync(
      path.join(REPO_ROOT, 'vite.config.ts'),
      'utf8',
    );
    const viteEnvTypes = fs.readFileSync(
      path.join(REPO_ROOT, 'src', 'vite-env.d.ts'),
      'utf8',
    );

    const forbiddenServerKeys = [
      'GEMINI_API_KEY',
      'BOOKS_API_KEY',
      'VITE_BOOKS_API_KEY',
      'HARDCOVER_API_KEY',
      'PRH_API_KEY',
      'GOOGLE_MAPS_API_KEY',
      'FIREBASE_SERVICE_ACCOUNT_KEY',
    ];

    for (const key of forbiddenServerKeys) {
      const exactIdentifier = new RegExp(`\\b${key}\\b`);
      expect(viteConfig).not.toMatch(exactIdentifier);
      expect(viteEnvTypes).not.toMatch(exactIdentifier);
    }
  });

  it('includes gitleaks config, pre-commit and pre-push hooks, and GitHub Actions secret scan workflow', () => {
    const gitleaksConfig = fs.readFileSync(
      path.join(REPO_ROOT, '.gitleaks.toml'),
      'utf8',
    );
    const preCommitHook = fs.readFileSync(
      path.join(REPO_ROOT, '.githooks', 'pre-commit'),
      'utf8',
    );
    const prePushHook = fs.readFileSync(
      path.join(REPO_ROOT, '.githooks', 'pre-push'),
      'utf8',
    );
    const workflow = fs.readFileSync(
      path.join(REPO_ROOT, '.github', 'workflows', 'secret-scan.yml'),
      'utf8',
    );

    expect(gitleaksConfig).toContain('useDefault = true');
    expect(gitleaksConfig).toContain('bookish-oauth-access-token');
    expect(preCommitHook).toContain('scripts/secret-scan.mjs --staged');
    expect(preCommitHook).toContain('gitleaks protect --staged');
    expect(prePushHook).toContain('npm run security:scan');
    expect(prePushHook).toContain('npm run compile');
    expect(prePushHook).toContain('npm run lint');
    expect(prePushHook).toContain('npx vitest run');
    expect(workflow).toContain('gitleaks detect');
    expect(workflow).toContain('security:scan:dist');
  });

  it('passes the repository secret scan cleanly on committable files', () => {
    const result = runSecretScanner([]);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain('[secret-scan] OK');
  });

  it('blocks synthetic API keys, PEM keys, and forbidden credential files while redacting values', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bookish-sec-test-'));
    try {
      const syntheticGoogleKey = `AIza${'SyDummyTestKey1234567890abcdef12345'}`;
      const syntheticOauthToken = `bk_at_${'SyntheticLeakToken0123456789abcd'}`;

      fs.writeFileSync(
        path.join(tmpDir, 'leak.ts'),
        [
          `export const k1 = '${syntheticGoogleKey}';`,
          `export const k2 = '${syntheticOauthToken}';`,
          `export const k3 = '-----BEGIN ${'PRIVATE KEY'}-----';`,
        ].join('\n'),
        'utf8',
      );
      fs.writeFileSync(
        path.join(tmpDir, 'prod-service-account.json'),
        '{"type":"service_account"}',
        'utf8',
      );

      const result = runSecretScanner(['--path', tmpDir]);
      expect(result.exitCode).toBe(1);
      expect(result.output).toContain('gcp-api-key');
      expect(result.output).toContain('bookish-oauth-token');
      expect(result.output).toContain('private-key-pem');
      expect(result.output).toContain('forbidden-credential-json');
      expect(result.output).not.toContain(syntheticGoogleKey);
      expect(result.output).not.toContain(syntheticOauthToken);
    } finally {
      fs.rmSync(tmpDir, {recursive: true, force: true});
    }
  });

  it('catches leaked server canary secrets in built client dist bundles without printing the secret', () => {
    const tmpDist = fs.mkdtempSync(
      path.join(os.tmpdir(), 'bookish-dist-test-'),
    );
    try {
      const canarySecret = 'canary-server-books-secret-987654321';
      fs.mkdirSync(path.join(tmpDist, 'assets'), {recursive: true});
      fs.writeFileSync(
        path.join(tmpDist, 'assets', 'index-test.js'),
        `console.log("${canarySecret}");`,
        'utf8',
      );
      fs.writeFileSync(
        path.join(tmpDist, 'server.cjs'),
        `console.log("${canarySecret}");`,
        'utf8',
      );

      const failRes = runSecretScanner(
        ['--check-dist', '--dist-dir', tmpDist],
        {BOOKS_API_KEY: canarySecret},
      );
      expect(failRes.exitCode).toBe(1);
      expect(failRes.output).toContain('BOOKS_API_KEY');
      expect(failRes.output).not.toContain(canarySecret);

      fs.writeFileSync(
        path.join(tmpDist, 'assets', 'index-test.js'),
        'console.log("clean client bundle");',
        'utf8',
      );
      const passRes = runSecretScanner(
        ['--check-dist', '--dist-dir', tmpDist],
        {BOOKS_API_KEY: canarySecret},
      );
      expect(passRes.exitCode).toBe(0);
    } finally {
      fs.rmSync(tmpDist, {recursive: true, force: true});
    }
  });

  it('blocks staged .env files and staged secret blobs in --staged pre-commit mode', () => {
    const tmpRepo = fs.mkdtempSync(
      path.join(os.tmpdir(), 'bookish-staged-test-'),
    );
    try {
      execFileSync('git', ['init'], {cwd: tmpRepo, stdio: 'ignore'});
      fs.writeFileSync(
        path.join(tmpRepo, '.env.local'),
        `${'GEMINI_API_KEY'}=dummy-staged-val-12345678\n`,
        'utf8',
      );
      execFileSync('git', ['add', '-f', '.env.local'], {
        cwd: tmpRepo,
        stdio: 'ignore',
      });

      const forbiddenRes = runSecretScanner(['--staged', '--path', tmpRepo]);
      expect(forbiddenRes.exitCode).toBe(1);
      expect(forbiddenRes.output).toContain('forbidden-env-file');

      execFileSync('git', ['rm', '--cached', '.env.local'], {
        cwd: tmpRepo,
        stdio: 'ignore',
      });
      fs.writeFileSync(
        path.join(tmpRepo, 'safe.ts'),
        'export const ok = true;\n',
        'utf8',
      );
      execFileSync('git', ['add', 'safe.ts'], {
        cwd: tmpRepo,
        stdio: 'ignore',
      });

      const cleanRes = runSecretScanner(['--staged', '--path', tmpRepo]);
      expect(cleanRes.exitCode).toBe(0);
      expect(cleanRes.output).toContain('[secret-scan] OK');
    } finally {
      fs.rmSync(tmpRepo, {recursive: true, force: true});
    }
  });
});
