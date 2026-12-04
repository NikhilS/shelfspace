/// <reference types="vitest" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv, type Plugin} from 'vite';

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
      environment: 'jsdom',
      setupFiles: ['./src/setupTests.ts'],
      globals: true,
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
      exclude: ['msw', 'msw/node', 'firebase-admin'],
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-router-dom',
        '@tanstack/react-query',
        '@tanstack/react-query-devtools',
        '@tanstack/react-query-persist-client',
        '@tanstack/query-async-storage-persister',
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
        'idb-keyval',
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
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) {
              return undefined;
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
            if (id.includes('zxing')) {
              return 'vendor-zxing';
            }
            if (id.includes('swiper')) {
              return 'vendor-swiper';
            }
            return undefined;
          },
        },
      },
    },
  };
});
