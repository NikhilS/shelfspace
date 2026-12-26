// @vitest-environment node
/**
 * @fileoverview Architectural style, naming, concept, and documentation-integrity
 * guardrails preventing backsliding from the Google TypeScript Style Guide and
 * book(ish) Evergreen Architecture Standards.
 */
import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const SRC_ROOT = path.join(REPO_ROOT, 'src');

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.antigravity',
  '.aistudio',
  'playwright-report',
  'test-results',
]);

function walkFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) {
    return out;
  }
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

function toPosixRelative(filePath: string): string {
  return path.relative(REPO_ROOT, filePath).split(path.sep).join('/');
}

function isTestOrFixtureFile(relPath: string): boolean {
  return (
    /\.test\.(ts|tsx|js)$/.test(relPath) ||
    relPath.startsWith('e2e/') ||
    relPath.startsWith('src/server/testing/') ||
    relPath === 'src/setupTests.ts'
  );
}

const RAW_TAILWIND_PALETTE_REGEX =
  /\b(?:bg|text|border|ring|fill|stroke|from|to|via|divide|outline|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g;

describe('codebaseConventions', () => {
  it('uses canonical package name "bookish" in package.json', () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'),
    ) as {name?: string};
    expect(pkg.name).toBe('bookish');
  });

  it('contains zero raw Tailwind palette color utilities in production TSX files', () => {
    const violations: string[] = [];
    for (const filePath of walkFiles(SRC_ROOT)) {
      const relPath = toPosixRelative(filePath);
      if (!relPath.endsWith('.tsx') || isTestOrFixtureFile(relPath)) {
        continue;
      }
      const content = fs.readFileSync(filePath, 'utf8');
      const matches = content.match(RAW_TAILWIND_PALETTE_REGEX);
      if (matches && matches.length > 0) {
        violations.push(
          `${relPath}: ${Array.from(new Set(matches)).join(', ')}`,
        );
      }
    }
    expect(violations).toEqual([]);
  });

  it('contains zero eslint-disable or @ts-* compiler suppressions across source files', () => {
    const suppressionRegex =
      /eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck/;
    const violations: string[] = [];
    for (const filePath of walkFiles(SRC_ROOT)) {
      const relPath = toPosixRelative(filePath);
      if (!/\.(ts|tsx|js)$/.test(relPath)) {
        continue;
      }
      if (relPath === 'src/server/testing/codebaseConventions.test.ts') {
        continue;
      }
      const lines = fs.readFileSync(filePath, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (suppressionRegex.test(line)) {
          violations.push(`${relPath}:${index + 1}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });
});
