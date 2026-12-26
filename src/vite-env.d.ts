/// <reference types="vite/client" />

declare const __BOOKISH_BUILD_INFO__:
  | {
      commitShort: string | null;
      commitFull: string | null;
      isDirty: boolean;
      lastChangedAtIso: string;
      builtAtIso: string;
      source: 'git' | 'env' | 'filesystem';
    }
  | undefined;

interface ImportMetaEnv {
  readonly VITE_USE_FIREBASE_EMULATOR?: string;
  readonly VITE_E2E_BYPASS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface NetworkInformationInfo {
  readonly effectiveType?: string;
  readonly downlink?: number;
  readonly rtt?: number;
  readonly saveData?: boolean;
}

interface BookishDebugToolkit {
  auditCache: () => Promise<unknown>;
  entity: (libraryId: string, bookId: string) => unknown;
  governor: () => Promise<unknown>;
  hardReset: () => Promise<void>;
  help: () => void;
}

interface ImageCaptureInstanceLike {
  takePhoto: () => Promise<Blob>;
}

interface ImageCaptureConstructorLike {
  new (track: MediaStreamTrack): ImageCaptureInstanceLike;
}

interface Window {
  __BOOKISH_BOOT_START__?: number;
  __BOOKISH_BOOTED__?: boolean;
  __BOOKISH_EARLY_ERRORS__?: string[];
  __BOOKISH_HARD_RESET__?: () => void;
  __BOOKISH_REPORT_LOG__?: (
    level: string,
    message: string,
    stack?: string,
    meta?: unknown,
  ) => void;
  __BOOKISH_NATIVE_FETCH__?: typeof fetch;
  __bookish?: BookishDebugToolkit;
  ImageCapture?: ImageCaptureConstructorLike;
}

interface Navigator {
  readonly connection?: NetworkInformationInfo;
}
