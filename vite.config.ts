/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv, type Plugin} from 'vite';

function resolveVendorChunkGroup(id: string): string | null {
  if (!id.includes('node_modules')) {
    return null;
  }
  if (
    id.includes('/react/') ||
    id.includes('/react-dom/') ||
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
  if (
    id.includes('lucide-react') ||
    id.includes('motion') ||
    id.includes('@radix-ui') ||
    id.includes('sonner')
  ) {
    return 'vendor-ui';
  }
  if (id.includes('@vis.gl') || id.includes('@googlemaps')) {
    return 'vendor-maps';
  }
  if (id.includes('zxing') || id.includes('barcode-detector')) {
    return 'vendor-zxing';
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

function stampServiceWorkerBuildVersion(): Plugin {
  return {
    name: 'bookish-stamp-sw-build-version',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const swDistPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swDistPath)) {
        return;
      }
      const assetsDir = path.join(distDir, 'assets');
      const assetFiles = fs.existsSync(assetsDir)
        ? fs.readdirSync(assetsDir).sort()
        : [];
      const digest = crypto
        .createHash('sha256')
        .update(assetFiles.join('|') || String(Date.now()))
        .digest('hex')
        .slice(0, 10);
      const rawSw = fs.readFileSync(swDistPath, 'utf-8');
      const stampedSw = rawSw.replace(
        /const CACHE_VERSION = '[^']+';/,
        `const CACHE_VERSION = 'v2-${digest}';`,
      );
      fs.writeFileSync(swDistPath, stampedSw, 'utf-8');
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

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [
      inlineFirebaseAppletConfigInDev(),
      react(),
      tailwindcss(),
      stampServiceWorkerBuildVersion(),
    ],
    test: {
      sharedViteServer: true,
      projects: [
        {
          extends: true,
          test: {
            name: 'node',
            environment: 'node',
            globals: true,
            include: [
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
    define: {
      'import.meta.env.VITE_BOOKS_API_KEY': JSON.stringify(
        env.BOOKS_API_KEY || env.VITE_BOOKS_API_KEY,
      ),
      'process.env.VITE_BOOKS_API_KEY': JSON.stringify(
        env.BOOKS_API_KEY || env.VITE_BOOKS_API_KEY || '',
      ),
      'process.env.BOOKS_API_KEY': JSON.stringify(
        env.BOOKS_API_KEY || env.VITE_BOOKS_API_KEY || '',
      ),
    },
    resolve: {
      alias: {
        '@': path.resolve(process.cwd(), './src'),
      },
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
        '@vis.gl/react-google-maps',
        'react-zxing',
        'papaparse',
        'three',
        'umap-js',
      ],
    },
    server: {
      hmr: false,
      watch: null,
      allowedHosts: true,
    },
    build: {
      chunkSizeWarningLimit: 2500,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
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
