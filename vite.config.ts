/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import {defineConfig, type Plugin} from 'vite';
import {
  collectOfflineChunkUrlsFromBundle,
  precompressDistAssets,
  writeOfflineChunksManifest,
} from './scripts/build/buildPostProcess.ts';
import {resolveBuildInfo} from './scripts/build/resolveBuildInfo.ts';
import {stampServiceWorkerFile} from './scripts/build/swBuildVersion.ts';

function resolveVendorChunkGroup(id: string): string | null {
  if (!id.includes('node_modules')) {
    return null;
  }
  if (
    id.includes('/react/') ||
    id.includes('/react-dom') ||
    id.includes('/react-router') ||
    id.includes('/scheduler/')
  ) {
    return 'vendor-react';
  }
  if (id.includes('firebase')) {
    return 'vendor-firebase';
  }
  if (id.includes('@tanstack') || id.includes('@trpc')) {
    return 'vendor-data';
  }
  if (id.includes('lucide-react')) {
    return 'vendor-icons';
  }
  if (id.includes('zxing') || id.includes('barcode-detector')) {
    return 'vendor-zxing';
  }
  if (id.includes('maplibre-gl')) {
    return 'vendor-maplibre';
  }
  if (id.includes('react-virtuoso')) {
    return 'vendor-virtuoso';
  }
  if (
    id.includes('react-hook-form') ||
    id.includes('@hookform/resolvers') ||
    id.includes('papaparse')
  ) {
    return 'vendor-forms';
  }
  if (
    id.includes('react-markdown') ||
    id.includes('remark-') ||
    id.includes('micromark') ||
    id.includes('mdast-') ||
    id.includes('/unified/')
  ) {
    return 'vendor-markdown';
  }
  return null;
}

function bookishBuildPostProcess(): Plugin {
  let offlineChunkUrls: string[] = [];
  return {
    name: 'bookish-build-post-process',
    apply: 'build',
    generateBundle(_options, bundle) {
      offlineChunkUrls = collectOfflineChunkUrlsFromBundle(bundle);
    },
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      writeOfflineChunksManifest(distDir, offlineChunkUrls);
      stampServiceWorkerFile(distDir);
      precompressDistAssets(distDir);
    },
  };
}

function inlineFirebaseAppletConfigInDev(): Plugin {
  return {
    name: 'bookish-inline-firebase-config-dev',
    enforce: 'pre',
    apply: 'serve',
    transform(code, id) {
      const cleanId = id.split('?')[0].replace(/\\/g, '/');
      if (!cleanId.endsWith('/src/firebase.ts')) {
        return null;
      }
      const cfgPath = path.resolve(
        process.cwd(),
        'firebase-applet-config.json',
      );
      if (!fs.existsSync(cfgPath)) {
        return null;
      }
      const rawJson = fs.readFileSync(cfgPath, 'utf-8').trim();
      return code.replace(
        /import\s+firebaseConfig\s+from\s+['"]\.\.\/firebase-applet-config\.json['"];?/,
        `const firebaseConfig = ${rawJson};`,
      );
    },
  };
}

export default defineConfig(() => {
  const buildInfo = resolveBuildInfo({cwd: process.cwd()});
  const enableLiveReload =
    process.env.ENABLE_LIVE_RELOAD === '1' ||
    process.env.ENABLE_LIVE_RELOAD === 'true';
  return {
    define: {
      __BOOKISH_BUILD_INFO__: JSON.stringify(buildInfo),
    },
    plugins: [
      inlineFirebaseAppletConfigInDev(),
      react(),
      tailwindcss(),
      bookishBuildPostProcess(),
    ],
    test: {
      sharedViteServer: true,
      coverage: {
        provider: 'v8',
        reporter: ['text', 'json-summary'],
        include: ['src/**/*.{ts,tsx}'],
        exclude: [
          'src/**/*.test.{ts,tsx}',
          'src/setupTests.ts',
          'src/server/testing/**',
          'src/vite-env.d.ts',
        ],
        thresholds: {
          lines: 40,
          functions: 40,
          branches: 35,
          statements: 40,
        },
      },
      projects: [
        {
          extends: true,
          test: {
            name: 'node',
            environment: 'node',
            globals: true,
            include: [
              'scripts/build/**/*.test.ts',
              'src/server/**/*.test.ts',
              'src/schemas/**/*.test.ts',
              'src/constants/**/*.test.ts',
              'src/workers/**/*.test.ts',
            ],
          },
        },
        {
          extends: true,
          test: {
            name: 'browser',
            environment: 'jsdom',
            setupFiles: ['./src/setupTests.ts'],
            globals: true,
            include: ['src/**/*.test.{ts,tsx}'],
            exclude: [
              'node_modules/**',
              'dist/**',
              'src/server/**/*.test.ts',
              'src/schemas/**/*.test.ts',
              'src/constants/**/*.test.ts',
              'src/workers/**/*.test.ts',
            ],
          },
        },
      ],
    },
    optimizeDeps: {
      entries: ['index.html', 'src/main.tsx'],
      exclude: ['firebase-admin'],
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-router-dom',
        '@tanstack/react-query',
        '@tanstack/react-query-devtools',
        '@trpc/client',
        '@trpc/react-query',
        '@trpc/server/observable',
        'zustand',
        'zustand/middleware',
        'firebase/app',
        'firebase/auth',
        'lucide-react',
        'motion/react',
        'clsx',
        'tailwind-merge',
        'class-variance-authority',
        'sonner',
        'zod',
        'react-hook-form',
        '@hookform/resolvers/zod',
        '@radix-ui/react-checkbox',
        '@radix-ui/react-dialog',
        '@radix-ui/react-select',
        'react-virtuoso',
        'react-markdown',
        'react-zxing',
        'papaparse',
        'umap-js',
      ],
    },
    server: enableLiveReload
      ? {
          hmr: true,
          allowedHosts: true,
        }
      : {
          hmr: false,
          watch: null,
          allowedHosts: true,
        },
    build: {
      chunkSizeWarningLimit: 1100,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                debugName: 'vendor-chunks',
                name(id) {
                  return resolveVendorChunkGroup(id);
                },
              },
            ],
          },
        },
      },
    },
  };
});
