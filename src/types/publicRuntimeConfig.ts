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
  /**
   * Loopback-only Firebase Auth Emulator URL (`http://127.0.0.1:9099`), injected
   * exclusively in local non-Cloud-Run emulator test runs when `FIREBASE_AUTH_EMULATOR_HOST`
   * is configured.
   */
  authEmulatorUrl?: string;
}
