// @vitest-environment node
/**
 * @fileoverview Architectural style, naming, concept, and documentation-integrity
 * guardrails preventing backsliding from the Google TypeScript Style Guide and
 * book(ish) Evergreen Architecture Standards.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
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

const HARDCODED_HEX_COLOR_REGEX =
  /(?:\b(?:bg|text|border|fill|stroke|ring|outline)-\[#[0-9a-fA-F]{3,8}\]|\b(?:fill|stroke|color|backgroundColor|borderColor)\s*[:=]\s*["']#[0-9a-fA-F]{3,8}["'])/g;

const BARREL_PACKAGES = [
  'src/types',
  'src/components/enrichment',
  'src/lib/clustering',
  'src/lib/reading-status-cache',
  'src/server/auth',
  'src/server/mcp',
  'src/server/services/agent-knowledge',
  'src/server/services/book',
  'src/server/services/catalog',
  'src/server/services/deduplication',
  'src/server/services/enrichment-job-coordinator',
  'src/server/services/gemini',
  'src/server/services/library',
  'src/server/services/metadata',
  'src/server/services/oauth',
  'src/server/services/reading-tracker',
  'src/server/services/recommendations',
  'src/server/services/scheduler',
  'src/server/services/staging',
];

let cachedSrcFiles: string[] | null = null;
function getSrcFiles(): string[] {
  if (!cachedSrcFiles) {
    cachedSrcFiles = walkFiles(SRC_ROOT);
  }
  return cachedSrcFiles;
}

interface ParsedSourceEntry {
  relPath: string;
  text: string;
  sf: ts.SourceFile;
}

let cachedProdTsFiles: ParsedSourceEntry[] | null = null;
function getProdTsSourceFiles(): ParsedSourceEntry[] {
  if (cachedProdTsFiles) {
    return cachedProdTsFiles;
  }
  const targetFiles = [
    path.join(REPO_ROOT, 'server.ts'),
    ...getSrcFiles().filter(f => /\.(ts|tsx)$/.test(f)),
  ];
  const entries: ParsedSourceEntry[] = [];
  for (const filePath of targetFiles) {
    const relPath = toPosixRelative(filePath);
    if (isTestOrFixtureFile(relPath)) {
      continue;
    }
    const text = fs.readFileSync(filePath, 'utf8');
    const sf = ts.createSourceFile(
      filePath,
      text,
      ts.ScriptTarget.Latest,
      true,
      relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    entries.push({relPath, text, sf});
  }
  cachedProdTsFiles = entries;
  return entries;
}

describe('codebaseConventions', () => {
  it('uses canonical package name "bookish" in package.json', () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'),
    ) as {name?: string};
    expect(pkg.name).toBe('bookish');
  });

  it('enforces pure relative imports with zero @/* path alias config or imports', () => {
    const tsconfig = fs.readFileSync(
      path.join(REPO_ROOT, 'tsconfig.json'),
      'utf8',
    );
    const viteConfig = fs.readFileSync(
      path.join(REPO_ROOT, 'vite.config.ts'),
      'utf8',
    );
    expect(tsconfig).not.toContain('"@/*"');
    expect(viteConfig).not.toMatch(/alias\s*:\s*\{[\s\S]*['"]@['"]/);

    const violations: string[] = [];
    for (const filePath of walkFiles(SRC_ROOT)) {
      const relPath = toPosixRelative(filePath);
      if (
        !/\.(ts|tsx|js|mjs|cjs)$/.test(relPath) ||
        relPath === 'src/server/testing/codebaseConventions.test.ts'
      ) {
        continue;
      }
      const lines = fs.readFileSync(filePath, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (/['"]@\//.test(line)) {
          violations.push(`${relPath}:${index + 1}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it('keeps all import statements in one contiguous block at the top of every TS/TSX file', () => {
    const violations: string[] = [];
    for (const {relPath, sf} of getProdTsSourceFiles()) {
      let seenNonImport = false;
      for (const stmt of sf.statements) {
        if (ts.isImportDeclaration(stmt)) {
          if (seenNonImport) {
            const line =
              sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
            violations.push(`${relPath}:${line}`);
          }
        } else if (!ts.isEmptyStatement(stmt)) {
          seenNonImport = true;
        }
      }
    }
    expect(violations).toEqual([]);
  }, 30_000);

  it('contains zero non-JSX block comments (/* ... */) in non-test TS files', () => {
    const violations: string[] = [];
    for (const {relPath, text, sf} of getProdTsSourceFiles()) {
      if (!relPath.endsWith('.ts') || relPath.endsWith('.d.ts')) {
        continue;
      }
      const seenPositions = new Set<number>();
      const inspectCommentRanges = (
        ranges: ts.CommentRange[] | undefined,
      ): void => {
        if (!ranges) {
          return;
        }
        for (const range of ranges) {
          if (
            range.kind !== ts.SyntaxKind.MultiLineCommentTrivia ||
            seenPositions.has(range.pos)
          ) {
            continue;
          }
          seenPositions.add(range.pos);
          const comment = text.slice(range.pos, range.end);
          if (
            !comment.startsWith('/**') &&
            !comment.startsWith('/*!') &&
            !/\/\*\s*vite-ignore\s*\*\//.test(comment) &&
            !/\/\*\s*[a-zA-Z_$][\w$]*=\s*\*\//.test(comment)
          ) {
            const line = sf.getLineAndCharacterOfPosition(range.pos).line + 1;
            violations.push(`${relPath}:${line}`);
          }
        }
      };
      const visit = (node: ts.Node): void => {
        inspectCommentRanges(ts.getLeadingCommentRanges(text, node.pos));
        inspectCommentRanges(ts.getTrailingCommentRanges(text, node.end));
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(violations).toEqual([]);
  }, 30_000);

  it('contains zero retired legacyQuarantine, swiper-no-swiping, or firebase-blueprint artifacts', () => {
    expect(fs.existsSync(path.join(REPO_ROOT, 'firebase-blueprint.json'))).toBe(
      false,
    );
    expect(
      fs.existsSync(path.join(SRC_ROOT, 'server/services/legacyQuarantine')),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(SRC_ROOT, 'workers/duplicateDetection.worker.ts'),
      ),
    ).toBe(false);
    expect(
      fs.existsSync(path.join(SRC_ROOT, 'lib/duplicateDetectionWorker.ts')),
    ).toBe(false);
    expect(
      fs.existsSync(path.join(SRC_ROOT, 'lib/duplicateDetection.ts')),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(SRC_ROOT, 'server/services/book/bookDuplicateMerge.ts'),
      ),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(SRC_ROOT, 'pages/shelf-care/DuplicateSection.tsx'),
      ),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(SRC_ROOT, 'pages/shelf-care/DuplicateMergeDialog.tsx'),
      ),
    ).toBe(false);

    const violations: string[] = [];
    for (const filePath of walkFiles(SRC_ROOT)) {
      const relPath = toPosixRelative(filePath);
      if (
        !/\.(ts|tsx|css)$/.test(relPath) ||
        relPath === 'src/server/testing/codebaseConventions.test.ts'
      ) {
        continue;
      }
      const lines = fs.readFileSync(filePath, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (/swiper-no-swiping|legacyQuarantine/.test(line)) {
          violations.push(`${relPath}:${index + 1}`);
        }
      });
    }
    expect(violations).toEqual([]);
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

  it('uses --font-display / font-display instead of legacy --font-serif / font-serif tokens', () => {
    const violations: string[] = [];
    for (const filePath of walkFiles(SRC_ROOT)) {
      const relPath = toPosixRelative(filePath);
      if (
        !/\.(ts|tsx|css)$/.test(relPath) ||
        relPath === 'src/server/testing/codebaseConventions.test.ts'
      ) {
        continue;
      }
      const lines = fs.readFileSync(filePath, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (/(?:--font-serif|\bfont-serif\b)/.test(line)) {
          violations.push(`${relPath}:${index + 1}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it('contains zero hardcoded CSS or SVG hex colors in non-illustration production TSX files', () => {
    const violations: string[] = [];
    for (const filePath of walkFiles(SRC_ROOT)) {
      const relPath = toPosixRelative(filePath);
      if (!relPath.endsWith('.tsx') || isTestOrFixtureFile(relPath)) {
        continue;
      }
      const content = fs.readFileSync(filePath, 'utf8');
      const matches = content.match(HARDCODED_HEX_COLOR_REGEX);
      if (matches && matches.length > 0) {
        violations.push(
          `${relPath}: ${Array.from(new Set(matches)).join(', ')}`,
        );
      }
    }
    expect(violations).toEqual([]);
  });

  it('enforces barrel encapsulation for all 16 barrel packages from external production files', () => {
    const violations: string[] = [];
    for (const {relPath, sf} of getProdTsSourceFiles()) {
      const fileDir = path.posix.dirname(relPath);
      for (const stmt of sf.statements) {
        if (
          !ts.isImportDeclaration(stmt) ||
          !ts.isStringLiteral(stmt.moduleSpecifier)
        ) {
          continue;
        }
        const spec = stmt.moduleSpecifier.text;
        if (!spec.startsWith('.')) {
          continue;
        }
        const resolved = path.posix.normalize(path.posix.join(fileDir, spec));
        for (const barrelDir of BARREL_PACKAGES) {
          if (fileDir === barrelDir || fileDir.startsWith(`${barrelDir}/`)) {
            continue;
          }
          if (
            resolved.startsWith(`${barrelDir}/`) &&
            resolved !== `${barrelDir}/index` &&
            resolved !== `${barrelDir}/index.ts`
          ) {
            const line =
              sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
            violations.push(`${relPath}:${line} -> ${spec}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  }, 30_000);

  it('uses kebab-case for every directory under src/', () => {
    const violations: string[] = [];
    const inspectDir = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) {
          continue;
        }
        const full = path.join(dir, entry.name);
        if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(entry.name)) {
          violations.push(toPosixRelative(full));
        }
        inspectDir(full);
      }
    };
    inspectDir(SRC_ROOT);
    expect(violations).toEqual([]);
  });

  it('enforces hook-only files in src/hooks/, removes orphan src/services/, and enforces clean file casing', () => {
    expect(fs.existsSync(path.join(SRC_ROOT, 'services'))).toBe(false);

    const hookViolations: string[] = [];
    for (const entry of fs.readdirSync(path.join(SRC_ROOT, 'hooks'))) {
      if (!/^use[A-Z].*\.tsx?$/.test(entry)) {
        hookViolations.push(`src/hooks/${entry}`);
      }
    }
    expect(hookViolations).toEqual([]);

    const casingViolations: string[] = [];
    for (const filePath of walkFiles(SRC_ROOT)) {
      const relPath = toPosixRelative(filePath);
      const base = path.basename(relPath);
      if (base.startsWith('_')) {
        casingViolations.push(`${relPath}: leading underscore filename`);
      }
      if (
        relPath.startsWith('src/components/') &&
        !relPath.startsWith('src/components/ui/') &&
        relPath.endsWith('.tsx') &&
        !isTestOrFixtureFile(relPath) &&
        !/^[A-Z]/.test(base)
      ) {
        casingViolations.push(`${relPath}: component TSX must be PascalCase`);
      }
      if (
        relPath.endsWith('.ts') &&
        !relPath.endsWith('.d.ts') &&
        !relPath.includes('/providers/') &&
        !/^[a-z]/.test(base)
      ) {
        casingViolations.push(`${relPath}: non-provider TS must be camelCase`);
      }
    }
    expect(casingViolations).toEqual([]);
  });

  it('standardizes page routes to *View.tsx, overlays to *Dialog (zero *Modal), and React 19 UI primitives', () => {
    const pageViolations: string[] = [];
    for (const entry of fs.readdirSync(path.join(SRC_ROOT, 'pages'), {
      withFileTypes: true,
    })) {
      if (
        entry.isFile() &&
        entry.name.endsWith('.tsx') &&
        !entry.name.endsWith('.test.tsx') &&
        !entry.name.endsWith('View.tsx')
      ) {
        pageViolations.push(`src/pages/${entry.name}`);
      }
    }
    expect(pageViolations).toEqual([]);

    const modalFileViolations: string[] = [];
    for (const filePath of walkFiles(SRC_ROOT)) {
      const relPath = toPosixRelative(filePath);
      if (/Modal/i.test(path.basename(relPath))) {
        modalFileViolations.push(relPath);
      }
    }
    expect(modalFileViolations).toEqual([]);

    const legacyUiRefViolations: string[] = [];
    for (const filePath of walkFiles(path.join(SRC_ROOT, 'components/ui'))) {
      const relPath = toPosixRelative(filePath);
      if (!relPath.endsWith('.tsx') || isTestOrFixtureFile(relPath)) {
        continue;
      }
      const content = fs.readFileSync(filePath, 'utf8');
      if (/\bReact\.forwardRef\b|\bReact\.ElementRef\b/.test(content)) {
        legacyUiRefViolations.push(relPath);
      }
    }
    expect(legacyUiRefViolations).toEqual([]);
  });

  it('enforces 1-to-1 tRPC router naming (zero *Api suffixes) and domain-aligned schema files', () => {
    const schemaApiViolations = fs
      .readdirSync(path.join(SRC_ROOT, 'schemas'))
      .filter(name => /Api\.ts$/i.test(name));
    expect(schemaApiViolations).toEqual([]);

    const routersDir = path.join(SRC_ROOT, 'server/trpc/routers');
    const routerEntries = fs.readdirSync(routersDir);
    const routerFiles = routerEntries.filter(
      name =>
        name.endsWith('.ts') &&
        !name.endsWith('.test.ts') &&
        name !== 'index.ts',
    );
    const routerIndexContent = fs.readFileSync(
      path.join(routersDir, 'index.ts'),
      'utf8',
    );

    const violations: string[] = [];
    for (const fileName of routerFiles) {
      const base = fileName.replace(/\.ts$/, '');
      if (/Api$/i.test(base) || base === 'metadata') {
        violations.push(`Router file has retired suffix/name: ${fileName}`);
      }
      const expectedExport = `${base}Router`;
      const content = fs.readFileSync(path.join(routersDir, fileName), 'utf8');
      if (!content.includes(`export const ${expectedExport}`)) {
        violations.push(`${fileName} missing export const ${expectedExport}`);
      }
      if (!routerIndexContent.includes(`${base}: ${expectedExport}`)) {
        violations.push(
          `routers/index.ts missing 1-to-1 mount '${base}: ${expectedExport}'`,
        );
      }
      if (!routerEntries.includes(`${base}.test.ts`)) {
        violations.push(`Missing co-located router test ${base}.test.ts`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('forbids retired domain terms (nanobanana, spruce-up outside redirect, uiStore) and legacy window globals', () => {
    const violations: string[] = [];
    const scanFiles = [
      path.join(REPO_ROOT, 'index.html'),
      path.join(REPO_ROOT, 'public/boot-recovery.js'),
      ...walkFiles(SRC_ROOT).filter(f => /\.(ts|tsx|js|css)$/.test(f)),
    ];
    for (const filePath of scanFiles) {
      const relPath = toPosixRelative(filePath);
      if (relPath === 'src/server/testing/codebaseConventions.test.ts') {
        continue;
      }
      const lines = fs.readFileSync(filePath, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (/nanobanana/i.test(line)) {
          violations.push(`${relPath}:${index + 1}: retired term 'nanobanana'`);
        }
        if (/\b(?:uiStore|useUIStore)\b/.test(line)) {
          violations.push(
            `${relPath}:${index + 1}: retired store name (use bookSelectionStore)`,
          );
        }
        if (
          /\b(?:__bookishHardResetAndReload|__reportClientLog|__nativeFetch)\b/.test(
            line,
          )
        ) {
          violations.push(
            `${relPath}:${index + 1}: legacy window global (use window.__BOOKISH_*__)`,
          );
        }
        if (/spruce/i.test(line)) {
          const isAllowedLegacyRedirect =
            relPath === 'src/App.tsx' &&
            line.includes('path="/library/:id/spruce-up"');
          if (!isAllowedLegacyRedirect) {
            violations.push(
              `${relPath}:${index + 1}: retired term 'spruce' (use Shelf Care)`,
            );
          }
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it('ensures every barrel package exports an index.ts with zero sibling re-export shims', () => {
    const violations: string[] = [];
    for (const barrelDir of BARREL_PACKAGES) {
      const absDir = path.join(REPO_ROOT, barrelDir);
      if (!fs.existsSync(path.join(absDir, 'index.ts'))) {
        violations.push(`${barrelDir}: missing index.ts barrel`);
      }
      for (const ext of ['.ts', '.tsx']) {
        const siblingPath = path.join(REPO_ROOT, `${barrelDir}${ext}`);
        if (fs.existsSync(siblingPath)) {
          violations.push(
            `${barrelDir}${ext}: forbidden sibling re-export shim`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('verifies every concrete repository path cited in README, AGENTS, CONTRIBUTING, and Evergreen docs exists on disk', () => {
    const docRelPaths = [
      'README.md',
      'AGENTS.md',
      'CONTRIBUTING.md',
      ...fs
        .readdirSync(path.join(REPO_ROOT, 'docs/evergreen'))
        .filter(name => name.endsWith('.md'))
        .map(name => `docs/evergreen/${name}`),
    ];

    const ROOT_FILES = new Set([
      'AGENTS.md',
      'CONTRIBUTING.md',
      'Dockerfile',
      'README.md',
      '.env.example',
      'eslint.config.cjs',
      'firebase.json',
      'firestore.indexes.json',
      'firestore.rules',
      'index.html',
      'package.json',
      'playwright.config.ts',
      'server.ts',
      'tsconfig.app.json',
      'tsconfig.json',
      'tsconfig.server.json',
      'tsconfig.worker.json',
      'vite.config.ts',
    ]);

    const PATH_PREFIX_REGEX =
      /^(?:src|scripts|public|e2e|docs|\.github|\.githooks)\//;
    const violations: string[] = [];

    for (const docRelPath of docRelPaths) {
      let content = fs.readFileSync(path.join(REPO_ROOT, docRelPath), 'utf8');
      if (docRelPath === 'docs/evergreen/README.md') {
        const changelogIndex = content.indexOf(
          '## IV. Living Architecture Changelog',
        );
        if (changelogIndex !== -1) {
          content = content.slice(0, changelogIndex);
        }
      }

      // Strip fenced code blocks (diagram/example prose) and scan inline backtick code spans
      const withoutCodeFences = content.replace(/```[\s\S]*?```/g, '');
      const backtickRegex = /`([^`\n]+)`/g;
      let match: RegExpExecArray | null;
      while ((match = backtickRegex.exec(withoutCodeFences)) !== null) {
        const rawToken = match[1]?.trim() ?? '';
        if (
          !rawToken ||
          /\s/.test(rawToken) ||
          /[<>*{}:()[\]$]/.test(rawToken)
        ) {
          continue;
        }
        const normalized = rawToken.replace(/^\.\//, '');
        const isTrackedPath =
          PATH_PREFIX_REGEX.test(normalized) || ROOT_FILES.has(normalized);
        if (!isTrackedPath) {
          continue;
        }
        const candidate = normalized.replace(/\/$/, '');
        if (!fs.existsSync(path.join(REPO_ROOT, candidate))) {
          violations.push(`${docRelPath}: missing path '${rawToken}'`);
        }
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

  it('permanently forbids all 13 deleted legacy enrichment files and retired enrichment symbols across src/', () => {
    const retiredFiles = [
      'src/server/services/limiters.ts',
      'src/server/services/enrichmentService.ts',
      'src/server/services/metadata/pluginSpecs.ts',
      'src/server/services/metadata/stageRunner.ts',
      'src/server/services/metadata/utils.ts',
      'src/server/services/gemini/coalescedDecisions.ts',
      'src/server/services/book/bookBatchBackgroundPersist.ts',
      'src/hooks/useBulkEnrichment.ts',
      'src/lib/bulkEnrichmentHelpers.ts',
      'src/lib/bulkEnrichmentSync.ts',
      'src/components/import/BulkEnrichmentBanner.tsx',
      'src/components/import/EnrichmentNotifyButton.tsx',
      'src/pages/library/ActiveLibraryEnrichmentBanner.tsx',
    ];
    for (const rel of retiredFiles) {
      expect(fs.existsSync(path.join(REPO_ROOT, rel))).toBe(false);
    }

    const retiredIdentifierRegex =
      /\b(?:useBulkEnrichment|BulkEnrichmentBanner|ActiveLibraryEnrichmentBanner|enrichmentService|coalescedDecisions|pluginSpecs|stageRunner|bookBatchBackgroundPersist|bulkEnrichmentHelpers|bulkEnrichmentSync|duplicateDetectionWorker|bookDuplicateMerge|DuplicateSection|DuplicateMergeDialog|adjudicateDuplicates|adjudicateDuplicateGroups|allowDuplicateGroup|listAllowedDuplicates|bookMergeDuplicatesSchema|enrichmentAdjudicateDuplicatesSchema)\b/;
    const violations: string[] = [];
    for (const filePath of walkFiles(SRC_ROOT)) {
      const relPath = toPosixRelative(filePath);
      if (
        !/\.(ts|tsx)$/.test(relPath) ||
        relPath === 'src/server/testing/codebaseConventions.test.ts'
      ) {
        continue;
      }
      const lines = fs.readFileSync(filePath, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (retiredIdentifierRegex.test(line)) {
          violations.push(`${relPath}:${index + 1}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it('enforces AbstractEnrichmentProvider inheritance on all metadata providers and unidirectional 6-layer enrichment imports', () => {
    const providersDir = path.join(
      SRC_ROOT,
      'server/services/metadata/providers',
    );
    const providerFiles = fs
      .readdirSync(providersDir)
      .filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    expect(providerFiles).toHaveLength(8);

    const inheritanceViolations: string[] = [];
    for (const fileName of providerFiles) {
      const full = path.join(providersDir, fileName);
      const text = fs.readFileSync(full, 'utf8');
      const sf = ts.createSourceFile(full, text, ts.ScriptTarget.Latest, true);
      let foundProviderClass = false;
      for (const stmt of sf.statements) {
        if (
          ts.isClassDeclaration(stmt) &&
          stmt.name?.text.endsWith('MetadataProvider')
        ) {
          foundProviderClass = true;
          const extendsClause = stmt.heritageClauses?.find(
            c => c.token === ts.SyntaxKind.ExtendsKeyword,
          );
          const baseName = extendsClause?.types[0]?.expression.getText(sf);
          if (baseName !== 'AbstractEnrichmentProvider') {
            inheritanceViolations.push(
              `${fileName}: expected extends AbstractEnrichmentProvider, got ${baseName ?? 'none'}`,
            );
          }
        }
      }
      if (!foundProviderClass) {
        inheritanceViolations.push(
          `${fileName}: missing *MetadataProvider class`,
        );
      }
    }
    expect(inheritanceViolations).toEqual([]);

    // Unidirectional 6-layer DAG boundary checks
    const layerViolations: string[] = [];
    for (const {relPath, sf} of getProdTsSourceFiles()) {
      const fileDir = path.posix.dirname(relPath);
      const isLayer0 =
        relPath.startsWith('src/types/') ||
        relPath.startsWith('src/constants/') ||
        relPath.startsWith('src/schemas/') ||
        relPath === 'src/lib/enrichmentProgress.ts';
      const isLayer1 =
        relPath.startsWith('src/server/services/scheduler/') ||
        relPath.startsWith('src/server/services/catalog/') ||
        relPath.startsWith('src/server/services/gemini/');
      const isLayer2 =
        relPath ===
          'src/server/services/metadata/abstractEnrichmentProvider.ts' ||
        relPath.startsWith('src/server/services/metadata/providers/');

      if (!isLayer0 && !isLayer1 && !isLayer2) {
        continue;
      }

      for (const stmt of sf.statements) {
        if (
          !ts.isImportDeclaration(stmt) ||
          !ts.isStringLiteral(stmt.moduleSpecifier)
        ) {
          continue;
        }
        const spec = stmt.moduleSpecifier.text;
        if (!spec.startsWith('.')) {
          continue;
        }
        const resolved = path.posix.normalize(path.posix.join(fileDir, spec));

        if (
          isLayer0 &&
          (resolved.startsWith('src/server') ||
            resolved.startsWith('src/stores') ||
            resolved.startsWith('src/hooks') ||
            resolved.startsWith('src/components') ||
            resolved.startsWith('src/pages'))
        ) {
          layerViolations.push(`Layer 0 violation: ${relPath} -> ${resolved}`);
        }

        if (
          isLayer1 &&
          (resolved.includes('enrichmentOrchestrator') ||
            resolved.startsWith(
              'src/server/services/enrichment-job-coordinator',
            ))
        ) {
          layerViolations.push(`Layer 1 violation: ${relPath} -> ${resolved}`);
        }

        if (
          isLayer2 &&
          (resolved.includes('enrichmentOrchestrator') ||
            resolved.includes('enrichmentDag') ||
            resolved.startsWith(
              'src/server/services/enrichment-job-coordinator',
            ))
        ) {
          layerViolations.push(`Layer 2 violation: ${relPath} -> ${resolved}`);
        }
      }
    }
    expect(layerViolations).toEqual([]);
  });
});
