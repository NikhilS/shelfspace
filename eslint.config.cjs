let customConfig = [];
let hasIgnoresFile = false;
try {
  require.resolve('./eslint.ignores.cjs');
  hasIgnoresFile = true;
} catch {
  // eslint.ignores.cjs doesn't exist
}

if (hasIgnoresFile) {
  const ignores = require('./eslint.ignores.cjs');
  customConfig = [{ignores}];
}

const firebaseRulesPlugin = require('@firebase/eslint-plugin-security-rules');
const globals = require('globals');
const unusedImportsPlugin = require('eslint-plugin-unused-imports');

const NODE_BUILTIN_BAN_PATHS = [
  'assert',
  'async_hooks',
  'buffer',
  'child_process',
  'crypto',
  'dns',
  'events',
  'fs',
  'http',
  'https',
  'module',
  'net',
  'os',
  'path',
  'perf_hooks',
  'stream',
  'timers',
  'tls',
  'url',
  'util',
  'worker_threads',
  'zlib',
].map(mod => ({
  name: mod,
  message: `Use the explicit Node.js built-in specifier 'node:${mod}' instead of '${mod}'.`,
}));

const PATH_ALIAS_BAN_PATTERNS = [
  {
    group: ['@/*'],
    message:
      'Google TypeScript Style Guide (§ 3.4.1): Use relative paths (`./`, `../`) for project-internal imports instead of `@/` aliases.',
  },
];

const BARREL_DEEP_IMPORT_PATTERNS = [
  {
    group: [
      '**/lib/clustering/*',
      '**/lib/reading-status-cache/*',
      '**/services/book/*',
      '**/services/catalog/*',
      '**/services/catalog/providers/*',
      '**/services/enrichment-job-coordinator/*',
      '**/services/gemini/*',
      '**/services/library/*',
      '**/services/metadata/*',
      '**/services/metadata/providers/*',
      '**/services/oauth/*',
      '**/services/reading-tracker/*',
      '**/services/recommendations/*',
      '**/services/staging/*',
    ],
    message:
      'Barrel Encapsulation: Import from the package index.ts barrel rather than deep internal files.',
  },
];

const CLIENT_FIRESTORE_BAN_PATHS = [
  {
    name: 'firebase/firestore',
    message:
      'Direct client Firestore SDK imports are forbidden (Evergreen Golden Rule). Route all data access through tRPC procedures.',
  },
  {
    name: '@firebase/firestore',
    message:
      'Direct client Firestore SDK imports are forbidden (Evergreen Golden Rule). Route all data access through tRPC procedures.',
  },
];

module.exports = [
  ...customConfig,
  ...require('gts'),
  firebaseRulesPlugin.flatRecommended,
  {
    rules: {
      curly: ['error', 'all'],
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    plugins: {
      'unused-imports': unusedImportsPlugin,
    },
    rules: {
      'unused-imports/no-unused-imports': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': 'error',
      '@typescript-eslint/no-inferrable-types': 'error',
      '@typescript-eslint/no-wrapper-object-types': 'error',
      '@typescript-eslint/no-empty-object-type': 'error',
      '@typescript-eslint/no-extraneous-class': 'error',
      '@typescript-eslint/consistent-indexed-object-style': ['error', 'record'],
      '@typescript-eslint/no-array-constructor': 'error',
      '@typescript-eslint/prefer-readonly': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {prefer: 'type-imports', fixStyle: 'inline-type-imports'},
      ],
      'default-case': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        {checksVoidReturn: {attributes: false}},
      ],
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/no-unnecessary-type-arguments': 'error',
      '@typescript-eslint/no-redundant-type-constituents': 'error',
      '@typescript-eslint/no-duplicate-type-constituents': 'error',
      '@typescript-eslint/no-base-to-string': 'error',
      '@typescript-eslint/no-for-in-array': 'error',
      '@typescript-eslint/no-implied-eval': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/prefer-promise-reject-errors': 'error',
      '@typescript-eslint/array-type': ['error', {default: 'array-simple'}],
      '@typescript-eslint/explicit-member-accessibility': [
        'error',
        {accessibility: 'no-public'},
      ],
      eqeqeq: ['error', 'always', {null: 'ignore'}],
      'array-callback-return': 'error',
      'no-constant-binary-expression': 'error',
      'no-promise-executor-return': 'error',
      'no-self-compare': 'error',
      'no-template-curly-in-string': 'error',
      'no-unmodified-loop-condition': 'error',
      'no-unreachable-loop': 'error',
      'no-useless-assignment': 'error',
      '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
      '@typescript-eslint/naming-convention': [
        'error',
        {
          selector: 'interface',
          format: ['PascalCase'],
          custom: {
            regex: '^I[A-Z]',
            match: false,
          },
        },
        {
          selector: 'typeParameter',
          format: ['PascalCase'],
          custom: {
            regex: '^T[A-Z]',
            match: false,
          },
        },
        {
          selector: 'enumMember',
          format: ['UPPER_CASE'],
        },
        {
          selector: ['class', 'typeAlias', 'enum'],
          format: ['PascalCase'],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ExportDefaultDeclaration',
          message:
            'Google TypeScript Style Guide (§ 3.3.2): Do not use default exports; always use named exports.',
        },
        {
          selector: 'ExportAllDeclaration',
          message:
            'Google TypeScript Style Guide (§ 3.3.3): Avoid `export *`; re-export explicit named/type symbols in barrel files.',
        },
        {
          selector:
            'ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[init.type="ArrowFunctionExpression"]',
          message:
            'Google TypeScript Style Guide (§ 4.5.1): Prefer named function declarations (`export function foo(...)`) over exported arrow functions.',
        },
        {
          selector:
            'Program > VariableDeclaration > VariableDeclarator[init.type="ArrowFunctionExpression"]',
          message:
            'Google TypeScript Style Guide (§ 4.5.1): Prefer named function declarations (`function foo(...)`) over top-level arrow functions.',
        },
        {
          selector:
            'Program > VariableDeclaration > VariableDeclarator[init.type="FunctionExpression"]',
          message:
            'Google TypeScript Style Guide (§ 4.5.1): Prefer named function declarations (`function foo(...)`) over top-level function expressions.',
        },
        {
          selector: 'TSEnumDeclaration[const=true]',
          message:
            'Google TypeScript Style Guide (§ 4.8.10): Do not use `const enum`; use standard `enum` or string literal unions.',
        },
        {
          selector:
            'Program > ExportNamedDeclaration > VariableDeclaration[kind!="const"]',
          message:
            'Google TypeScript Style Guide (§ 3.3.4): Do not use mutable exports (`export let` / `export var`).',
        },
        {
          selector: 'ExpressionStatement > Literal[value="use client"]',
          message:
            'Do not include Next.js `"use client"` directives in this Vite SPA.',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [...CLIENT_FIRESTORE_BAN_PATHS, ...NODE_BUILTIN_BAN_PATHS],
          patterns: PATH_ALIAS_BAN_PATTERNS,
        },
      ],
    },
  },
  {
    // Client-Server Isolation: browser code must never import server modules or firebase-admin
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: [
      'src/server/**',
      'src/lib/trpc.ts',
      '**/*.test.ts',
      '**/*.test.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...CLIENT_FIRESTORE_BAN_PATHS,
            ...NODE_BUILTIN_BAN_PATHS,
            {
              name: 'firebase-admin',
              message:
                'Browser code must never import firebase-admin. Keep Admin SDK usage inside src/server/.',
            },
          ],
          patterns: [
            ...PATH_ALIAS_BAN_PATTERNS,
            ...BARREL_DEEP_IMPORT_PATTERNS,
            {
              group: [
                'firebase-admin/*',
                '**/server/**',
                '../server/**',
                './server/**',
                '@/server/**',
              ],
              message:
                'Client-Server Boundary Violation: Browser modules must not import from src/server/**. Share contracts via src/types/, src/schemas/, or src/constants/.',
            },
          ],
        },
      ],
    },
  },
  {
    // Server-Secret Boundary: browser code must never reference server-only API keys or credentials
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/server/**', '**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...[
          'GEMINI_API_KEY',
          'VITE_GEMINI_API_KEY',
          'BOOKS_API_KEY',
          'VITE_BOOKS_API_KEY',
          'HARDCOVER_API_KEY',
          'VITE_HARDCOVER_API_KEY',
          'PRH_API_KEY',
          'VITE_PRH_API_KEY',
          'GOOGLE_MAPS_API_KEY',
          'FIREBASE_SERVICE_ACCOUNT_KEY',
          'VITE_FIREBASE_SERVICE_ACCOUNT_KEY',
        ].map(property => ({
          object: 'env',
          property,
          message: `Secret Boundary Violation: ${property} is server-only and must never be referenced from client code.`,
        })),
      ],
    },
  },
  {
    // Feature-Debug Isolation: diagnostics are captured exclusively at the 4 architectural choke points
    files: [
      'src/pages/**/*.ts',
      'src/pages/**/*.tsx',
      'src/components/**/*.ts',
      'src/components/**/*.tsx',
      'src/hooks/**/*.ts',
      'src/hooks/**/*.tsx',
    ],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...CLIENT_FIRESTORE_BAN_PATHS,
            ...NODE_BUILTIN_BAN_PATHS,
            {
              name: 'firebase-admin',
              message:
                'Browser code must never import firebase-admin. Keep Admin SDK usage inside src/server/.',
            },
          ],
          patterns: [
            ...PATH_ALIAS_BAN_PATTERNS,
            ...BARREL_DEEP_IMPORT_PATTERNS,
            {
              group: [
                'firebase-admin/*',
                '**/server/**',
                '../server/**',
                './server/**',
                '@/server/**',
              ],
              message:
                'Client-Server Boundary Violation: Browser modules must not import from src/server/**. Share contracts via src/types/, src/schemas/, or src/constants/.',
            },
            {
              group: [
                '**/debug/**',
                '../debug/**',
                '../../debug/**',
                '@/debug/**',
                '**/diagnosticsSink',
                '**/diagnosticsSink.ts',
                '@/lib/diagnosticsSink',
              ],
              message:
                'Cross-Cutting Diagnostics Rule: Feature pages, components, and hooks must not import src/debug/** or diagnosticsSink directly. Instrumentation belongs exclusively in the 4 architectural choke points (tRPC link, IDB/QueryClient persister, Web Worker/SSE adapters, and server procedures).',
            },
          ],
        },
      ],
    },
  },
  {
    // Server Barrel Encapsulation & Structured Logging: use package index.ts barrels and Pino serverLogger
    files: ['server.ts', 'src/server/**/*.ts', 'src/server/**/*.tsx'],
    ignores: ['**/*.test.ts', '**/*.test.tsx', 'src/server/testing/**'],
    rules: {
      'no-console': 'error',
      'no-restricted-imports': [
        'error',
        {
          paths: [...CLIENT_FIRESTORE_BAN_PATHS, ...NODE_BUILTIN_BAN_PATHS],
          patterns: [
            ...PATH_ALIAS_BAN_PATTERNS,
            ...BARREL_DEEP_IMPORT_PATTERNS,
          ],
        },
      ],
    },
  },
  {
    // Isomorphic Constants Isolation: src/constants/** must remain pure data/helpers with zero UI imports
    files: ['src/constants/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...CLIENT_FIRESTORE_BAN_PATHS,
            ...NODE_BUILTIN_BAN_PATHS,
            {
              name: 'react',
              message:
                'Isomorphic Constants Violation: src/constants/** must not import React.',
            },
          ],
          patterns: [
            ...PATH_ALIAS_BAN_PATTERNS,
            ...BARREL_DEEP_IMPORT_PATTERNS,
            {
              group: [
                '../pages/**',
                '../../pages/**',
                '../components/**',
                '../../components/**',
                '../hooks/**',
                '../../hooks/**',
              ],
              message:
                'Layering Violation: src/constants/** must not import from src/pages/**, src/components/**, or src/hooks/**.',
            },
          ],
        },
      ],
    },
  },
  {
    // Production Type Safety: forbid non-null assertions (!) outside tests and test doubles
    files: ['src/**/*.ts', 'src/**/*.tsx', '*.ts'],
    ignores: [
      '**/*.test.ts',
      '**/*.test.tsx',
      'src/server/testing/**',
      'src/setupTests.ts',
    ],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'error',
    },
  },
  {
    // Explicit Return Types on exported non-UI boundary modules (Google TS Style Guide § 4.5.1)
    files: [
      'src/server/**/*.ts',
      'src/lib/**/*.ts',
      'src/schemas/**/*.ts',
      'src/constants/**/*.ts',
    ],
    ignores: [
      '**/*.test.ts',
      'src/server/testing/**',
      'src/server/auth/procedures.ts',
    ],
    rules: {
      '@typescript-eslint/explicit-module-boundary-types': 'error',
    },
  },
  {
    files: ['vite.config.ts', 'playwright.config.ts'],
    rules: {
      'no-restricted-syntax': 'off',
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: globals.node,
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['**/*.rules'],
    rules: {
      'prettier/prettier': 'off',
    },
  },
];
