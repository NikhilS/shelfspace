export interface PublicFirebaseConfigOverrides {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

export interface PublicRuntimeConfig {
  googleMapsApiKey?: string;
  firebase?: PublicFirebaseConfigOverrides;
}

declare global {
  interface Window {
    __BOOKISH_PUBLIC_CONFIG__?: PublicRuntimeConfig;
  }
}

/**
 * Reads the synchronously injected public runtime configuration from
 * `window.__BOOKISH_PUBLIC_CONFIG__`. Contains ONLY public browser keys
 * (never server-only credentials like `GOOGLE_MAPS_API_KEY` or `GEMINI_API_KEY`).
 */
export function getPublicRuntimeConfig(): PublicRuntimeConfig {
  if (typeof window === 'undefined') {
    return {};
  }
  const injected = window.__BOOKISH_PUBLIC_CONFIG__;
  if (!injected || typeof injected !== 'object' || Array.isArray(injected)) {
    return {};
  }
  return injected;
}

/**
 * Resolves the browser-restricted Google Maps JS API key, preferring
 * runtime-injected `window.__BOOKISH_PUBLIC_CONFIG__.googleMapsApiKey`
 * over build-time `VITE_GOOGLE_MAPS_API_KEY`.
 */
export function getPublicGoogleMapsApiKey(): string {
  const runtimeKey = getPublicRuntimeConfig().googleMapsApiKey?.trim();
  if (runtimeKey) {
    return runtimeKey;
  }
  if (
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_GOOGLE_MAPS_API_KEY === 'string'
  ) {
    return import.meta.env.VITE_GOOGLE_MAPS_API_KEY.trim();
  }
  return '';
}

/**
 * Merges static `firebase-applet-config.json` defaults with runtime public
 * Firebase Web overrides injected by the server (e.g., staging vs. production Cloud Run).
 */
export function resolvePublicFirebaseConfig<T extends Record<string, unknown>>(
  baseConfig: T,
): T & PublicFirebaseConfigOverrides {
  const overrides = getPublicRuntimeConfig().firebase;
  if (!overrides) {
    return {...baseConfig};
  }
  const merged: Record<string, unknown> = {...baseConfig};
  const allowedKeys: Array<keyof PublicFirebaseConfigOverrides> = [
    'apiKey',
    'authDomain',
    'projectId',
    'storageBucket',
    'messagingSenderId',
    'appId',
  ];
  for (const key of allowedKeys) {
    const val = overrides[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      merged[key] = val.trim();
    }
  }
  return merged as T & PublicFirebaseConfigOverrides;
}
