import {describe, it, expect} from 'vitest';
import fs from 'fs';
import path from 'path';

describe('PWA, Service Worker & Stale-Bundle Boot Recovery Configuration', () => {
  it('includes theme-color, apple-touch-icon, and capture-phase stale-bundle auto-recovery in index.html', () => {
    const indexPath = path.resolve(process.cwd(), 'index.html');
    const html = fs.readFileSync(indexPath, 'utf-8');

    expect(html).toContain('<meta name="theme-color" content="#faf7f2" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/icon.png" />');
    expect(html).toContain('attemptBootAutoRecovery');
    expect(html).toContain('__bookish_boot_recovery_ts');
    expect(html).toContain('readLastRecoveryTimestamp');
    expect(html).toContain("u.searchParams.set('_cb'");
    // Must register capture-phase error listener (`true`) so non-bubbling <script>/<link> 404s are caught
    expect(html).toMatch(
      /window\.addEventListener\(\s*'error'[\s\S]*?,\s*true\s*\)/,
    );
  });

  it('clears boot recovery sessionStorage & window.name guards, skips SW in iframes, and strips _cb query param on mount in src/main.tsx', () => {
    const mainPath = path.resolve(process.cwd(), 'src/main.tsx');
    const mainCode = fs.readFileSync(mainPath, 'utf-8');

    expect(mainCode).toContain('window.self !== window.top');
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
    expect(config).toContain('stampServiceWorkerBuildVersion');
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

  it('hardens public/sw.js against auth-bridge redirects, ?import JSON modules, non-JS cache poisoning, and stale shell hashes', () => {
    const swPath = path.resolve(process.cwd(), 'public/sw.js');
    const swCode = fs.readFileSync(swPath, 'utf-8');

    expect(swCode).toContain("url.pathname === '/firebase-applet-config.json'");
    expect(swCode).toContain("url.searchParams.has('import')");
    expect(swCode).toContain("url.searchParams.has('_cb')");
    expect(swCode).toContain("url.searchParams.has('__aistudio_auth_token')");
    expect(swCode).toContain("networkResponse.type === 'opaqueredirect'");
    expect(swCode).toContain('isCacheableStaticResponse');
    expect(swCode).toContain('evictStaleAppShell');
  });
});
