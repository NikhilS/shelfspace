import {initializeApp} from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';
import {
  getPublicRuntimeConfig,
  resolvePublicFirebaseConfig,
} from './lib/publicRuntimeConfig';

interface EmulatorAuthWindow extends Window {
  __BOOKISH_EMULATOR_SIGN_IN__?: (
    email: string,
    password: string,
  ) => Promise<void>;
}

// Initialize Firebase App & Authentication for client-side OAuth token generation.
// Runtime server-injected overrides (window.__BOOKISH_PUBLIC_CONFIG__.firebase) take precedence.
// All Firestore and Cloud Storage operations route exclusively through the server tRPC Gateway.
export const app = initializeApp(resolvePublicFirebaseConfig(firebaseConfig));
export const auth = getAuth(app);

const runtimeAuthEmulatorUrl = getPublicRuntimeConfig().authEmulatorUrl;
const useViteAuthEmulator =
  typeof import.meta !== 'undefined' &&
  import.meta.env &&
  import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true';

const resolvedAuthEmulatorUrl =
  runtimeAuthEmulatorUrl ||
  (useViteAuthEmulator ? 'http://127.0.0.1:9099' : '');

if (resolvedAuthEmulatorUrl) {
  connectAuthEmulator(auth, resolvedAuthEmulatorUrl, {disableWarnings: true});
  if (typeof window !== 'undefined') {
    (window as EmulatorAuthWindow).__BOOKISH_EMULATOR_SIGN_IN__ = async (
      email: string,
      password: string,
    ) => {
      await signInWithEmailAndPassword(auth, email, password);
    };
  }
}
