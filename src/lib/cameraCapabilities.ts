import {convertBlobToResizedJpegDataUrl} from './shareTargetStore';

export interface ZoomCapabilityRange {
  min: number;
  max: number;
  step: number;
}

export interface TrackCameraCapabilities {
  supportsTorch: boolean;
  zoom: ZoomCapabilityRange | null;
}

interface RawMediaTrackCapabilities {
  torch?: boolean;
  zoom?: {
    min?: number;
    max?: number;
    step?: number;
  };
}

interface ImageCaptureInstance {
  takePhoto: () => Promise<Blob>;
}

interface ImageCaptureConstructor {
  new (track: MediaStreamTrack): ImageCaptureInstance;
}

export interface DetectedHardwareBarcode {
  rawValue?: string;
  format?: string;
}

export interface HardwareBarcodeDetectorInstance {
  detect: (source: ImageBitmapSource) => Promise<DetectedHardwareBarcode[]>;
}

export interface HardwareBarcodeDetectorConstructor {
  new (options?: {formats?: string[]}): HardwareBarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
}

export const HIGH_RES_REAR_VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  facingMode: {ideal: 'environment'},
  width: {ideal: 1920},
  height: {ideal: 1080},
};

const TARGET_ISBN_BARCODE_FORMATS = ['ean_13', 'ean_8', 'upc_a'] as const;

export async function openRearCameraStream(
  nav: Navigator | undefined = typeof navigator !== 'undefined'
    ? navigator
    : undefined,
): Promise<MediaStream> {
  if (!nav?.mediaDevices?.getUserMedia) {
    throw new Error('Camera access is not supported in this browser.');
  }
  try {
    return await nav.mediaDevices.getUserMedia({
      video: HIGH_RES_REAR_VIDEO_CONSTRAINTS,
      audio: false,
    });
  } catch (err) {
    const errName = err instanceof Error ? err.name : '';
    if (
      errName === 'NotAllowedError' ||
      errName === 'PermissionDeniedError' ||
      errName === 'SecurityError'
    ) {
      throw err;
    }
    return nav.mediaDevices.getUserMedia({
      video: {facingMode: 'environment'},
      audio: false,
    });
  }
}

export function readTrackCameraCapabilities(
  stream: MediaStream | null | undefined,
): TrackCameraCapabilities {
  const track = stream?.getVideoTracks?.()[0];
  if (!track || typeof track.getCapabilities !== 'function') {
    return {supportsTorch: false, zoom: null};
  }

  try {
    const caps = track.getCapabilities() as RawMediaTrackCapabilities;
    const supportsTorch = caps?.torch === true;
    let zoom: ZoomCapabilityRange | null = null;
    if (
      caps?.zoom &&
      typeof caps.zoom.min === 'number' &&
      typeof caps.zoom.max === 'number' &&
      caps.zoom.max > caps.zoom.min
    ) {
      zoom = {
        min: caps.zoom.min,
        max: caps.zoom.max,
        step:
          typeof caps.zoom.step === 'number' && caps.zoom.step > 0
            ? caps.zoom.step
            : 0.1,
      };
    }
    return {supportsTorch, zoom};
  } catch {
    return {supportsTorch: false, zoom: null};
  }
}

export async function applyTrackTorch(
  stream: MediaStream | null | undefined,
  enabled: boolean,
): Promise<boolean> {
  const track = stream?.getVideoTracks?.()[0];
  if (!track || typeof track.applyConstraints !== 'function') {
    return false;
  }
  try {
    await track.applyConstraints({
      advanced: [{torch: enabled} as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}

export async function applyTrackZoom(
  stream: MediaStream | null | undefined,
  targetZoom: number,
  range?: ZoomCapabilityRange | null,
): Promise<boolean> {
  const track = stream?.getVideoTracks?.()[0];
  if (!track || typeof track.applyConstraints !== 'function') {
    return false;
  }
  const clamped = range
    ? Math.min(range.max, Math.max(range.min, targetZoom))
    : targetZoom;
  try {
    await track.applyConstraints({
      advanced: [{zoom: clamped} as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}

export async function captureHighResPhotoDataUrl(
  stream: MediaStream | null | undefined,
  videoElement: HTMLVideoElement | null,
  options?: {maxDimension?: number; quality?: number},
): Promise<string | null> {
  const maxDimension = options?.maxDimension ?? 1920;
  const quality = options?.quality ?? 0.85;

  const track = stream?.getVideoTracks?.()[0];
  const win =
    typeof window !== 'undefined'
      ? (window as unknown as {ImageCapture?: ImageCaptureConstructor})
      : undefined;
  if (track && track.readyState === 'live' && win?.ImageCapture) {
    try {
      const imageCapture = new win.ImageCapture(track);
      const photoBlob = await imageCapture.takePhoto();
      if (photoBlob && photoBlob.size > 0) {
        return await convertBlobToResizedJpegDataUrl(
          photoBlob,
          maxDimension,
          quality,
        );
      }
    } catch {
      // Fall back cleanly to video frame canvas capture
    }
  }

  if (!videoElement || typeof document === 'undefined') {
    return null;
  }
  let width = videoElement.videoWidth;
  let height = videoElement.videoHeight;
  if (!width || !height) {
    return null;
  }
  if (width > maxDimension || height > maxDimension) {
    const scale = Math.min(maxDimension / width, maxDimension / height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }
  ctx.drawImage(videoElement, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', quality);
}

export async function createHardwareIsbnBarcodeDetector(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): Promise<HardwareBarcodeDetectorInstance | null> {
  if (!win) {
    return null;
  }
  const ctor = (
    win as Window & {BarcodeDetector?: HardwareBarcodeDetectorConstructor}
  ).BarcodeDetector;
  if (!ctor) {
    return null;
  }

  try {
    let formats: string[] = [...TARGET_ISBN_BARCODE_FORMATS];
    if (typeof ctor.getSupportedFormats === 'function') {
      const supported = await ctor.getSupportedFormats();
      formats = TARGET_ISBN_BARCODE_FORMATS.filter(fmt =>
        supported.includes(fmt),
      );
      if (formats.length === 0) {
        return null;
      }
    }
    return new ctor({formats});
  } catch {
    return null;
  }
}
