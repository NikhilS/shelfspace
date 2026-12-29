import {describe, it, expect} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('PWA, Service Worker & Stale-Bundle Boot Recovery Configuration', () => {
  it('keeps index.html lean (<8 KB) with theme-color, apple-touch-icon, early capture listener, and deferred boot-recovery.js auto-recovery', () => {
    const indexPath = path.resolve(process.cwd(), 'index.html');
    const html = fs.readFileSync(indexPath, 'utf-8');
    const bootRecoveryPath = path.resolve(
      process.cwd(),
      'public/boot-recovery.js',
    );
    const bootRecoveryCode = fs.readFileSync(bootRecoveryPath, 'utf-8');

    expect(Buffer.byteLength(html, 'utf-8')).toBeLessThan(8 * 1024);
    expect(html).toContain('<meta name="theme-color" content="#faf7f2" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/icon.png" />');
    expect(html).toContain('src="/boot-recovery.js"');
    // Must register capture-phase error listener (`true`) so non-bubbling <script>/<link> 404s are caught early
    expect(html).toMatch(
      /window\.addEventListener\(\s*'error'[\s\S]*?,\s*true\s*\)/,
    );

    expect(html).not.toContain('__BOOKISH_NATIVE_FETCH__');
    expect(html).not.toContain('Object.defineProperty');
    expect(bootRecoveryCode).not.toContain('ais-dev-');
    expect(bootRecoveryCode).not.toContain('_aistudio-iframe');
    expect(bootRecoveryCode).not.toContain('__BOOKISH_NATIVE_FETCH__');
    expect(bootRecoveryCode).toContain('attemptBootAutoRecovery');
    expect(bootRecoveryCode).toContain('__bookish_boot_recovery_ts');
    expect(bootRecoveryCode).toContain('readLastRecoveryTimestamp');
    expect(bootRecoveryCode).toContain("u.searchParams.set('_cb'");
    expect(bootRecoveryCode).toMatch(
      /window\.addEventListener\(\s*'error'[\s\S]*?,\s*true,?\s*\)/,
    );
  });

  it('clears boot recovery sessionStorage & window.name guards and strips _cb query param on mount in src/main.tsx', () => {
    const mainPath = path.resolve(process.cwd(), 'src/main.tsx');
    const mainCode = fs.readFileSync(mainPath, 'utf-8');

    expect(mainCode).not.toContain('window.self !== window.top');
    expect(mainCode).toContain(
      "sessionStorage.removeItem('__bookish_boot_recovery_ts')",
    );
    expect(mainCode).toContain(
      "sessionStorage.removeItem('__bookish_stale_asset_reload')",
    );
    expect(mainCode).toContain("window.name.startsWith('__bookish_cb:')");
    expect(mainCode).toContain("currentUrl.searchParams.delete('_cb')");
  });

  it('inlines firebase-applet-config.json in dev, stamps dist/sw.js CACHE_VERSION on build, and emits Clear-Site-Data on _cb reloads', () => {
    const viteConfigPath = path.resolve(process.cwd(), 'vite.config.ts');
    const config = fs.readFileSync(viteConfigPath, 'utf-8');
    expect(config).not.toContain('vite-plugin-pwa');
    expect(config).toContain('stampServiceWorkerFile');
    expect(config).toContain('writeOfflineChunksManifest');
    expect(config).toContain('precompressDistAssets');
    expect(config).toContain('inlineFirebaseAppletConfigInDev');
    expect(config).toContain('react-markdown');
    expect(config).toContain('umap-js');

    const createApiAppPath = path.resolve(
      process.cwd(),
      'src/server/createApiApp.ts',
    );
    const apiAppCode = fs.readFileSync(createApiAppPath, 'utf-8');
    expect(apiAppCode).toContain('SELF_DESTROYING_SW');
    expect(apiAppCode).toContain('self.clients.claim()');
    expect(apiAppCode).not.toContain('client.navigate');
    expect(apiAppCode).toContain("app.get('/sw.js'");

    const serverPath = path.resolve(process.cwd(), 'server.ts');
    const serverCode = fs.readFileSync(serverPath, 'utf-8');
    expect(serverCode).toContain('X-Bookish-Stale-Asset');
    expect(serverCode).toContain('Clear-Site-Data');
    expect(serverCode).toContain('/src/main.tsx?b=');
    expect(serverCode).not.toContain('__bookish_stale_asset_reload');
  });

  it('hardens public/sw.js against redirects, ?import JSON modules, non-JS cache poisoning, and stale shell hashes without AI Studio shims', () => {
    const swPath = path.resolve(process.cwd(), 'public/sw.js');
    const swCode = fs.readFileSync(swPath, 'utf-8');

    expect(swCode).toContain("url.pathname === '/firebase-applet-config.json'");
    expect(swCode).toContain("url.searchParams.has('import')");
    expect(swCode).toContain("url.searchParams.has('_cb')");
    expect(swCode).not.toContain('__aistudio');
    expect(swCode).not.toContain('aistudio.google.com');
    expect(swCode).toContain("networkResponse.type === 'opaqueredirect'");
    expect(swCode).toContain('isCacheableStaticResponse');
    expect(swCode).toContain('evictStaleAppShell');
    expect(swCode).toContain("url.pathname === '/share-target'");
    expect(swCode).toContain("self.addEventListener('notificationclick'");
    expect(swCode).toContain('WARM_OFFLINE_CHUNKS');
  });

  it('ships genuine PNG icons (including separate padded maskable icon), Android shortcuts, Web Share Target, and viewport-fit=cover', () => {
    const indexPath = path.resolve(process.cwd(), 'index.html');
    const html = fs.readFileSync(indexPath, 'utf-8');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('#12100e');

    const manifestPath = path.resolve(
      process.cwd(),
      'public/manifest.webmanifest',
    );
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
      launch_handler?: {client_mode?: string};
      icons: Array<{src: string; sizes: string; purpose: string; type: string}>;
      shortcuts?: Array<{name: string; url: string}>;
      share_target?: {
        action: string;
        method: string;
        params?: {files?: Array<{name: string}>};
      };
    };

    expect(manifest.launch_handler?.client_mode).toBe('navigate-existing');
    expect(manifest.shortcuts?.map(s => s.url)).toEqual([
      '/reading/add?tab=scan',
      '/reading/add?tab=search',
      '/?shelf=reading',
    ]);
    expect(manifest.share_target?.action).toBe('/share-target');
    expect(manifest.share_target?.method).toBe('POST');
    expect(manifest.share_target?.params?.files?.[0]?.name).toBe('photos');

    const anyIcons = manifest.icons.filter(i => i.purpose === 'any');
    const maskableIcons = manifest.icons.filter(i => i.purpose === 'maskable');
    expect(anyIcons.length).toBeGreaterThanOrEqual(2);
    expect(maskableIcons.length).toBe(1);
    expect(maskableIcons[0]?.src).toBe('/icon-maskable-512.png');

    // Verify all public PNG icon files carry authentic PNG magic bytes (89 50 4e 47)
    for (const relIcon of [
      'public/icon.png',
      'public/icon-192.png',
      'public/icon-512.png',
      'public/icon-maskable-512.png',
    ]) {
      const buf = fs.readFileSync(path.resolve(process.cwd(), relIcon));
      expect(buf.subarray(0, 4).toString('hex')).toBe('89504e47');
    }
  });
});
