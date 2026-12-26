/* global window, document, navigator, caches, sessionStorage, URL, URLSearchParams, setTimeout */
(function () {
  if (typeof window === 'undefined') {
    return;
  }

  function reportClientLog(level, message, stack, meta) {
    try {
      const fn = window.__nativeFetch || window.fetch;
      if (typeof fn === 'function') {
        fn('/api/client-log', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            level: level,
            message: String(message || ''),
            stack: stack ? String(stack) : undefined,
            url: window.location.href,
            userAgent: navigator.userAgent,
            meta: meta,
          }),
        }).catch(() => {});
      }
    } catch {
      // Ignore client log transport errors
    }
  }
  window.__reportClientLog = reportClientLog;

  const RECOVERY_TS_KEY = '__bookish_boot_recovery_ts';
  const WINDOW_NAME_PREFIX = '__bookish_cb:';
  const RECOVERY_COOLDOWN_MS = 25000;
  let isRecovering = false;
  let didInlineModuleRetry = false;
  const failedResources = Array.isArray(window.__BOOKISH_EARLY_ERRORS__)
    ? window.__BOOKISH_EARLY_ERRORS__.slice(0, 8)
    : [];

  function buildCacheBustedUrl() {
    try {
      const u = new URL(window.location.href);
      u.searchParams.set('_cb', String(Date.now()));
      return u.toString();
    } catch {
      const sep = window.location.href.indexOf('?') === -1 ? '?' : '&';
      return window.location.href + sep + '_cb=' + Date.now();
    }
  }

  function clearServiceWorkersAndCaches() {
    const tasks = [];
    try {
      if ('serviceWorker' in navigator) {
        const unregisterAll = function () {
          return navigator.serviceWorker
            .getRegistrations()
            .then(regs => {
              return Promise.all(
                regs.map(r => {
                  return r.unregister().catch(() => {});
                }),
              );
            })
            .catch(() => {});
        };
        if (
          navigator.serviceWorker.controller &&
          window.location &&
          window.location.hostname.indexOf('ais-dev-') === 0
        ) {
          tasks.push(
            navigator.serviceWorker
              .register('/sw.js', {scope: '/'})
              .then(reg => {
                return reg.update().then(() => {
                  return new Promise(resolve => {
                    setTimeout(resolve, 350);
                  });
                });
              })
              .catch(() => {})
              .then(unregisterAll),
          );
        } else {
          tasks.push(unregisterAll());
        }
      }
      if ('caches' in window) {
        tasks.push(
          caches
            .keys()
            .then(keys => {
              return Promise.all(
                keys.map(k => {
                  return caches.delete(k);
                }),
              );
            })
            .catch(() => {}),
        );
      }
    } catch {
      // Ignore cache/SW API errors
    }
    return Promise.race([
      Promise.all(tasks),
      new Promise(resolve => {
        setTimeout(resolve, 1500);
      }),
    ]);
  }

  try {
    if (window.location && window.location.hostname.indexOf('ais-dev-') === 0) {
      clearServiceWorkersAndCaches();
    }
  } catch {
    // Ignore hostname inspection errors
  }

  function readLastRecoveryTimestamp() {
    let maxTs = 0;
    try {
      const cbVal = parseInt(
        new URLSearchParams(window.location.search).get('_cb') || '0',
        10,
      );
      if (cbVal > maxTs) {
        maxTs = cbVal;
      }
    } catch {
      // Ignore URLSearchParams errors
    }
    try {
      const sessionTs = parseInt(
        sessionStorage.getItem(RECOVERY_TS_KEY) || '0',
        10,
      );
      if (sessionTs > maxTs) {
        maxTs = sessionTs;
      }
    } catch {
      // Ignore storage access errors
    }
    try {
      if (
        typeof window.name === 'string' &&
        window.name.indexOf(WINDOW_NAME_PREFIX) === 0
      ) {
        const nameTs = parseInt(
          window.name.slice(WINDOW_NAME_PREFIX.length),
          10,
        );
        if (nameTs > maxTs) {
          maxTs = nameTs;
        }
      }
    } catch {
      // Ignore window.name access errors
    }
    return maxTs;
  }

  function writeRecoveryTimestamp(ts) {
    try {
      sessionStorage.setItem(RECOVERY_TS_KEY, String(ts));
      sessionStorage.removeItem('__bookish_stale_asset_reload');
    } catch {
      // Ignore storage access errors
    }
    try {
      if (!window.name || window.name.indexOf(WINDOW_NAME_PREFIX) === 0) {
        window.name = WINDOW_NAME_PREFIX + String(ts);
      }
    } catch {
      // Ignore window.name access errors
    }
  }

  function clearRecoveryTimestamps() {
    try {
      sessionStorage.removeItem(RECOVERY_TS_KEY);
      sessionStorage.removeItem('__bookish_stale_asset_reload');
    } catch {
      // Ignore storage access errors
    }
    try {
      if (
        typeof window.name === 'string' &&
        window.name.indexOf(WINDOW_NAME_PREFIX) === 0
      ) {
        window.name = '';
      }
    } catch {
      // Ignore window.name access errors
    }
  }

  window.__bookishHardResetAndReload = function () {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      window.location.reload();
      return;
    }
    clearRecoveryTimestamps();
    clearServiceWorkersAndCaches().finally(() => {
      window.location.replace(buildCacheBustedUrl());
    });
  };

  function bindResetButton() {
    const resetBtn = document.getElementById('boot-reset-btn');
    if (resetBtn && !resetBtn.dataset.boundReset) {
      resetBtn.dataset.boundReset = '1';
      resetBtn.addEventListener('click', () => {
        if (typeof window.__bookishHardResetAndReload === 'function') {
          window.__bookishHardResetAndReload();
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindResetButton, {
      once: true,
    });
  } else {
    bindResetButton();
  }

  function attemptBootAutoRecovery(reason, detailUrl) {
    if (isRecovering || window.__BOOKISH_BOOTED__) {
      return false;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return false;
    }
    const lastTs = readLastRecoveryTimestamp();
    if (lastTs && Date.now() - lastTs < RECOVERY_COOLDOWN_MS) {
      return false;
    }
    writeRecoveryTimestamp(Date.now());
    isRecovering = true;
    const subtitleEl = document.getElementById('boot-subtitle');
    if (subtitleEl) {
      subtitleEl.textContent = 'Refreshing Archive…';
    }
    reportClientLog('warn', 'Auto-recovering boot: ' + reason, undefined, {
      detailUrl: detailUrl || undefined,
      swControlled: Boolean(
        navigator.serviceWorker && navigator.serviceWorker.controller,
      ),
    });
    clearServiceWorkersAndCaches().finally(() => {
      window.location.replace(buildCacheBustedUrl());
    });
    return true;
  }

  function isStaleModuleRuntimeError(msg) {
    const lower = String(msg || '').toLowerCase();
    return (
      lower.indexOf('does not provide an export named') !== -1 ||
      lower.indexOf('failed to fetch dynamically imported module') !== -1 ||
      lower.indexOf('importing a module script failed') !== -1 ||
      lower.indexOf('error loading dynamically imported module') !== -1 ||
      lower.indexOf('unable to preload css') !== -1
    );
  }

  function isBenignViteWsError(msg, stack) {
    const combined = (
      String(msg || '') +
      ' ' +
      String(stack || '')
    ).toLowerCase();
    return (
      combined.indexOf('websocket closed without opened') !== -1 ||
      combined.indexOf('failed to connect to websocket') !== -1 ||
      combined.indexOf('@vite/client') !== -1
    );
  }

  function showBootFailureUI(title, detail) {
    if (window.__BOOKISH_BOOTED__ || isRecovering) {
      return;
    }
    bindResetButton();
    const subtitleEl = document.getElementById('boot-subtitle');
    const errBox = document.getElementById('boot-error-box');
    const actionsEl = document.getElementById('boot-actions');
    if (subtitleEl) {
      subtitleEl.textContent = title || 'Startup error detected';
      subtitleEl.style.animation = 'none';
      subtitleEl.style.color = '#991b1b';
    }
    if (errBox && detail) {
      errBox.style.display = 'block';
      errBox.style.textAlign = 'left';
      errBox.style.background = '#fef2f2';
      errBox.style.border = '1px solid #fecaca';
      errBox.style.color = '#991b1b';
      errBox.style.padding = '12px';
      errBox.style.borderRadius = '8px';
      errBox.style.fontFamily =
        'ui-monospace, SFMono-Regular, Menlo, monospace';
      errBox.style.fontSize = '11px';
      errBox.style.whiteSpace = 'pre-wrap';
      errBox.style.wordBreak = 'break-word';
      errBox.style.maxHeight = '180px';
      errBox.style.overflow = 'auto';
      errBox.textContent = detail;
    }
    if (actionsEl) {
      actionsEl.style.display = 'flex';
    }
  }

  function handleFailedResourceUrl(resourceUrl, isScriptTag) {
    if (
      failedResources.length < 8 &&
      failedResources.indexOf(resourceUrl) === -1
    ) {
      failedResources.push(resourceUrl);
    }
    if (window.__BOOKISH_BOOTED__) {
      return;
    }
    if (
      !didInlineModuleRetry &&
      isScriptTag &&
      resourceUrl.indexOf('/src/main.tsx') !== -1
    ) {
      didInlineModuleRetry = true;
      const subtitleEl = document.getElementById('boot-subtitle');
      if (subtitleEl) {
        subtitleEl.textContent = 'Reconnecting to Archive…';
      }
      clearServiceWorkersAndCaches().then(() => {
        if (window.__BOOKISH_BOOTED__) {
          return;
        }
        import('/src/main.tsx?retry=' + Date.now()).catch(retryErr => {
          if (window.__BOOKISH_BOOTED__) {
            return;
          }
          const retryMsg = String(
            (retryErr && (retryErr.message || retryErr)) ||
              'import retry failed',
          );
          if (!attemptBootAutoRecovery('dev-entry-retry-failed', resourceUrl)) {
            reportClientLog(
              'error',
              'Failed to load boot resource: ' +
                resourceUrl +
                ' (' +
                retryMsg +
                ')',
            );
            showBootFailureUI(
              'Application failed to load scripts',
              'Could not load required resource:\n' +
                resourceUrl +
                '\n' +
                retryMsg,
            );
          }
        });
      });
      return;
    }
    if (!attemptBootAutoRecovery('resource-load-error', resourceUrl)) {
      reportClientLog('error', 'Failed to load boot resource: ' + resourceUrl);
      showBootFailureUI(
        'Application failed to load scripts',
        'Could not load required resource:\n' + resourceUrl,
      );
    }
  }

  // Drain any early asset errors captured before this deferred script executed
  if (failedResources.length > 0 && !window.__BOOKISH_BOOTED__) {
    handleFailedResourceUrl(
      failedResources[0],
      failedResources[0].indexOf('.js') !== -1 ||
        failedResources[0].indexOf('.tsx') !== -1,
    );
  }

  window.addEventListener('vite:preloadError', event => {
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    if (!attemptBootAutoRecovery('vite-preload-error', window.location.href)) {
      reportClientLog('warn', 'Vite chunk preload error', undefined, {
        href: window.location.href,
      });
    }
  });

  window.addEventListener(
    'error',
    event => {
      const target = event && event.target;
      if (!target || target === window) {
        return;
      }
      const tag = String(target.tagName || '').toUpperCase();
      if (tag !== 'SCRIPT' && tag !== 'LINK') {
        return;
      }
      const resourceUrl = String(target.src || target.href || '');
      if (
        !resourceUrl ||
        resourceUrl.indexOf('fonts.googleapis.com') !== -1 ||
        resourceUrl.indexOf('fonts.gstatic.com') !== -1 ||
        resourceUrl.indexOf('_aistudio-iframe') !== -1
      ) {
        return;
      }
      const rel = String(target.rel || '').toLowerCase();
      if (
        tag === 'LINK' &&
        rel &&
        rel !== 'modulepreload' &&
        rel !== 'stylesheet'
      ) {
        return;
      }
      handleFailedResourceUrl(resourceUrl, tag === 'SCRIPT');
    },
    true,
  );

  window.addEventListener('error', event => {
    if (event && event.target && event.target !== window) {
      return;
    }
    const msg = event.message || 'Uncaught window error';
    const stack =
      (event.error && event.error.stack) ||
      (event.filename
        ? event.filename + ':' + event.lineno + ':' + event.colno
        : '');
    if (isBenignViteWsError(msg, stack)) {
      return;
    }
    if (
      !window.__BOOKISH_BOOTED__ &&
      isStaleModuleRuntimeError(msg) &&
      attemptBootAutoRecovery('stale-module-runtime-error', msg)
    ) {
      return;
    }
    reportClientLog('error', msg, stack);
    if (!window.__BOOKISH_BOOTED__) {
      showBootFailureUI(
        'Application failed to finish loading',
        msg + (stack ? '\n' + stack : ''),
      );
    }
  });

  window.addEventListener('unhandledrejection', event => {
    const reason = event.reason;
    const msg =
      (reason && (reason.message || String(reason))) ||
      'Unhandled Promise Rejection';
    const stack = reason && reason.stack ? String(reason.stack) : undefined;
    if (isBenignViteWsError(msg, stack)) {
      if (event && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      return;
    }
    if (
      !window.__BOOKISH_BOOTED__ &&
      isStaleModuleRuntimeError(msg) &&
      attemptBootAutoRecovery('stale-module-rejection', msg)
    ) {
      if (event && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      return;
    }
    reportClientLog('warn', 'UnhandledRejection: ' + msg, stack);
  });

  function evaluateBootWatchdog(elapsedLabel) {
    if (window.__BOOKISH_BOOTED__ || isRecovering) {
      return;
    }
    const swControlled = Boolean(
      navigator.serviceWorker && navigator.serviceWorker.controller,
    );
    if (
      (swControlled || failedResources.length > 0) &&
      attemptBootAutoRecovery(
        'watchdog-' + elapsedLabel,
        failedResources[0] || window.location.pathname,
      )
    ) {
      return;
    }
    const detail =
      'React root did not mount within ' +
      elapsedLabel +
      ' on ' +
      window.location.pathname +
      '.' +
      (failedResources.length > 0
        ? '\nFailed resources: ' + failedResources.join(', ')
        : ' Click Clear Cache & Reload below to fetch a fresh copy.');
    reportClientLog('warn', detail, undefined, {
      readyState: document.readyState,
      swControlled: swControlled,
      failedResources: failedResources,
      online: navigator.onLine,
    });
    showBootFailureUI('Taking longer than expected to load', detail);
  }

  setTimeout(() => {
    if (window.__BOOKISH_BOOTED__ || isRecovering) {
      return;
    }
    if (document.readyState === 'loading' && failedResources.length === 0) {
      setTimeout(() => {
        evaluateBootWatchdog('22s');
      }, 7000);
      return;
    }
    evaluateBootWatchdog('15s');
  }, 15000);
})();
