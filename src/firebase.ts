import {initializeApp} from 'firebase/app';
import {getAuth, connectAuthEmulator} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';
import {resolvePublicFirebaseConfig} from './lib/publicRuntimeConfig';

// Initialize Firebase App & Authentication for client-side OAuth token generation.
// Runtime server-injected overrides (window.__BOOKISH_PUBLIC_CONFIG__.firebase) take precedence.
// All Firestore and Cloud Storage operations route exclusively through the server tRPC Gateway.
export const app = initializeApp(resolvePublicFirebaseConfig(firebaseConfig));
export const auth = getAuth(app);

if (
  typeof import.meta !== 'undefined' &&
  import.meta.env &&
  import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true'
) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', {disableWarnings: true});
}
