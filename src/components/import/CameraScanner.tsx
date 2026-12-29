import type React from 'react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {
  Camera,
  Flashlight,
  Smartphone,
  UploadCloud,
  ZoomIn,
} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '../ui/button';
import {Input} from '../ui/input';
import {ShelfViewfinderIllustration} from '../ui/empty-state-illustrations';
import {trpc} from '../../lib/trpc';
import {attachCroppedSpinesFromShelfImage} from '../../lib/spineCropper';
import {useScreenWakeLock} from '../../hooks/useScreenWakeLock';
import {
  applyTrackTorch,
  applyTrackZoom,
  captureHighResPhotoDataUrl,
  openRearCameraStream,
  readTrackCameraCapabilities,
  type TrackCameraCapabilities,
} from '../../lib/cameraCapabilities';
import {
  consumeStagedSharedPhoto,
  convertBlobToResizedJpegDataUrl,
} from '../../lib/shareTargetStore';
import {cn, triggerHaptics} from '../../lib/utils';

export interface ExtractedShelfBook {
  title: string;
  author: string;
  isbn?: string;
  genres?: string[];
  format?: 'physical' | 'digital';
  spineImageUrl?: string;
}

export interface CameraScannerProps {
  onBooksExtracted: (books: ExtractedShelfBook[]) => void;
  isExtracting: boolean;
  setIsExtracting: (extracting: boolean) => void;
}

const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

type SupportedShelfMimeType =
  | 'image/jpeg'
  | 'image/jpg'
  | 'image/png'
  | 'image/webp'
  | 'image/heic'
  | 'image/heif';

export function CameraScanner({
  onBooksExtracted,
  isExtracting,
  setIsExtracting,
}: CameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const streamReqId = useRef<number | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);

  const [isCameraActive, setIsCameraActive] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [capabilities, setCapabilities] = useState<TrackCameraCapabilities>({
    supportsTorch: false,
    zoom: null,
  });
  const [torchOn, setTorchOn] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);

  useScreenWakeLock(isCameraActive && !isExtracting);

  const parseShelfImageMutation = trpc.catalog.parseShelfImage.useMutation();
  const extractMutationRef = useRef(parseShelfImageMutation);
  extractMutationRef.current = parseShelfImageMutation;

  const onBooksExtractedRef = useRef(onBooksExtracted);
  onBooksExtractedRef.current = onBooksExtracted;
  const setIsExtractingRef = useRef(setIsExtracting);
  setIsExtractingRef.current = setIsExtracting;

  const stopCamera = useCallback(() => {
    if (streamReqId.current !== null) {
      clearTimeout(streamReqId.current);
      streamReqId.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
        track.stop();
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
    setTorchOn(false);
  }, []);

  const extractFromBase64 = useCallback(
    async (
      base64Image: string,
      mimeType: SupportedShelfMimeType,
      announceSuccessCount: boolean,
    ) => {
      setIsExtractingRef.current(true);
      try {
        const rawResult = await extractMutationRef.current.mutateAsync({
          base64Image,
          mimeType,
        });
        const books = rawResult?.books ?? [];
        const booksWithSpines = await attachCroppedSpinesFromShelfImage(
          base64Image,
          books,
        );
        setIsExtractingRef.current(false);
        onBooksExtractedRef.current(booksWithSpines);
        if (booksWithSpines.length === 0) {
          toast.error('No books found in image.');
        } else if (announceSuccessCount) {
          toast.success(
            `Found ${booksWithSpines.length} ${booksWithSpines.length === 1 ? 'book' : 'books'}.`,
          );
        }
      } catch (error) {
        setIsExtractingRef.current(false);
        if (error instanceof Error) {
          toast.error(error.message);
        } else {
          toast.error('Failed to extract books from image.');
        }
      }
    },
    [],
  );

  const startCamera = useCallback(async () => {
    try {
      let stream: MediaStream;
      try {
        stream = await openRearCameraStream();
      } catch (err) {
        const error = err as Error;
        if (
          error.name === 'OverconstrainedError' ||
          error.name === 'NotFoundError' ||
          error.name === 'NotReadableError' ||
          (error.message && error.message.includes('video source'))
        ) {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
          });
        } else {
          throw err;
        }
      }
      streamRef.current = stream;
      const caps = readTrackCameraCapabilities(stream);
      setCapabilities(caps);
      if (caps.zoom) {
        setZoomLevel(Math.max(1, caps.zoom.min));
      }

      const attachStream = () => {
        if (!streamRef.current) {
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.onloadedmetadata = () => {
            setIsCameraActive(true);
          };
        } else {
          streamReqId.current = window.setTimeout(attachStream, 50);
        }
      };
      attachStream();
    } catch (err) {
      const error = err as Error;
      console.error(error);
      if (error.name === 'NotAllowedError') {
        toast.error(
          'Camera access denied. Allow camera permissions in your browser or upload a shelf photo instead.',
        );
      } else {
        toast.error('Could not access camera.');
      }
    }
  }, []);

  useEffect(() => {
    const sharedPhoto = consumeStagedSharedPhoto();
    if (sharedPhoto?.dataUrl) {
      void extractFromBase64(sharedPhoto.dataUrl, 'image/jpeg', true);
      return () => stopCamera();
    }
    void startCamera();
    return () => stopCamera();
  }, [extractFromBase64, startCamera, stopCamera]);

  const captureAndExtract = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      toast.error('Camera stream not ready yet.');
      return;
    }

    triggerHaptics(18);
    const base64Image = await captureHighResPhotoDataUrl(
      streamRef.current,
      video,
      {
        maxDimension: 1600,
        quality: 0.85,
      },
    );
    if (!base64Image) {
      toast.error('Camera stream not ready yet.');
      return;
    }

    await extractFromBase64(base64Image, 'image/jpeg', true);
  };

  const processImageFile = async (file: File) => {
    const normalizedType =
      file.type ||
      (/\.(heic|heif)$/i.test(file.name) ? 'image/heic' : 'image/jpeg');
    if (!ALLOWED_UPLOAD_MIME_TYPES.has(normalizedType)) {
      toast.error(
        'Please choose a supported image file (JPEG, PNG, WebP, or HEIC).',
      );
      return;
    }
    const mimeType = normalizedType as SupportedShelfMimeType;
    setIsExtracting(true);
    stopCamera();
    try {
      let base64Image: string;
      let effectiveMime: SupportedShelfMimeType = mimeType;
      try {
        base64Image = await convertBlobToResizedJpegDataUrl(file);
        effectiveMime = 'image/jpeg';
      } catch {
        base64Image = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => {
            if (typeof reader.result === 'string' && reader.result.length > 0) {
              resolve(reader.result);
            } else {
              reject(new Error('Failed to read image'));
            }
          };
          reader.onerror = () =>
            reject(reader.error ?? new Error('Read error'));
          reader.readAsDataURL(file);
        });
      }
      await extractFromBase64(base64Image, effectiveMime, true);
    } catch {
      setIsExtracting(false);
      toast.error('Failed to process image file.');
    } finally {
      if (imageInputRef.current) {
        imageInputRef.current.value = '';
      }
      if (nativeCameraInputRef.current) {
        nativeCameraInputRef.current.value = '';
      }
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      return;
    }
    await processImageFile(file);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) {
      return;
    }
    await processImageFile(file);
  };

  const handleToggleTorch = async () => {
    const nextTorch = !torchOn;
    const applied = await applyTrackTorch(streamRef.current, nextTorch);
    if (applied) {
      triggerHaptics(10);
      setTorchOn(nextTorch);
    }
  };

  const handleStepZoom = async () => {
    const range = capabilities.zoom;
    if (!range) {
      return;
    }
    const maxCap = Math.min(range.max, 3);
    const candidate =
      zoomLevel >= maxCap - 0.1
        ? Math.max(1, range.min)
        : Math.min(maxCap, Math.round((zoomLevel + 0.5) * 10) / 10);
    const applied = await applyTrackZoom(streamRef.current, candidate, range);
    if (applied) {
      triggerHaptics(10);
      setZoomLevel(candidate);
    }
  };

  if (isExtracting) {
    return (
      <div
        role="status"
        className="py-20 px-6 flex flex-col items-center justify-center w-full bg-surface-container-low/40 rounded-xl border border-outline-variant/50"
      >
        <ShelfViewfinderIllustration scanning className="w-24 h-20 mb-5" />
        <h3 className="font-display font-semibold text-xl sm:text-2xl text-on-surface tracking-tight mb-2">
          Reading Your Bookshelf…
        </h3>
        <p className="text-on-surface-variant font-sans text-sm text-center max-w-xs leading-relaxed">
          Detecting spines, titles, and authors from your shelf photo.
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="shelf-camera-dropzone"
      onDragOver={e => {
        e.preventDefault();
        if (!isDraggingOver) {
          setIsDraggingOver(true);
        }
      }}
      onDragLeave={() => setIsDraggingOver(false)}
      onDrop={e => void handleDrop(e)}
      className={cn(
        'w-full max-w-md aspect-[3/4] bg-on-surface rounded-xl overflow-hidden relative shadow-elevation-2 border transition-colors',
        isDraggingOver
          ? 'border-primary ring-2 ring-primary/35'
          : 'border-outline-variant/40',
      )}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="w-full h-full object-cover"
      />

      <Input
        type="file"
        accept="image/*"
        className="hidden"
        ref={imageInputRef}
        data-testid="shelf-upload-image-input"
        onChange={e => void handleImageUpload(e)}
      />
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        ref={nativeCameraInputRef}
        data-testid="native-phone-camera-input"
        onChange={e => void handleImageUpload(e)}
      />

      {isDraggingOver && (
        <div className="absolute inset-0 z-30 bg-surface/90 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center pointer-events-none">
          <UploadCloud className="w-10 h-10 text-primary mb-2" />
          <p className="font-display text-base font-semibold text-on-surface">
            Drop Bookshelf Photo to Scan
          </p>
        </div>
      )}

      {isCameraActive && (capabilities.supportsTorch || capabilities.zoom) && (
        <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
          {capabilities.zoom && (
            <button
              type="button"
              onClick={() => void handleStepZoom()}
              data-testid="shelf-camera-zoom-btn"
              aria-label={`Camera zoom ${zoomLevel}x`}
              className="inline-flex items-center gap-1 min-h-[38px] px-2.5 rounded-lg bg-black/70 text-white border border-white/25 text-xs font-mono tabular-nums font-semibold backdrop-blur-sm hover:bg-black/85 transition-colors cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>{zoomLevel.toFixed(1)}x</span>
            </button>
          )}
          {capabilities.supportsTorch && (
            <button
              type="button"
              onClick={() => void handleToggleTorch()}
              data-testid="shelf-camera-torch-toggle"
              aria-pressed={torchOn}
              aria-label={
                torchOn ? 'Turn off flashlight' : 'Turn on flashlight'
              }
              className={`inline-flex items-center justify-center min-h-[38px] min-w-[38px] px-2.5 rounded-lg border text-xs font-sans font-semibold backdrop-blur-sm transition-colors cursor-pointer ${
                torchOn
                  ? 'bg-warning text-on-warning border-warning/80'
                  : 'bg-black/70 text-white border-white/25 hover:bg-black/85'
              }`}
            >
              <Flashlight className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {isCameraActive ? (
        <div className="absolute bottom-4 sm:bottom-5 left-0 right-0 flex flex-col gap-2 px-4">
          <Button
            type="button"
            variant="outline"
            onClick={() => void captureAndExtract()}
            data-testid="capture-shelf-action"
            className="bg-surface/95 backdrop-blur-md rounded-lg font-semibold shadow-elevation-2 flex items-center gap-2 hover:bg-surface-container-low min-h-[44px] w-full justify-center whitespace-nowrap"
          >
            <Camera size={18} strokeWidth={2} />
            <span>Capture Shelf</span>
          </Button>
          <div className="grid grid-cols-2 gap-2 w-full">
            <Button
              type="button"
              variant="default"
              onClick={() => nativeCameraInputRef.current?.click()}
              data-testid="native-phone-camera-btn"
              className="rounded-lg font-semibold shadow-elevation-2 flex items-center gap-1.5 min-h-[42px] justify-center text-xs whitespace-nowrap"
            >
              <Smartphone size={15} strokeWidth={2} />
              <span>Phone Camera</span>
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={() => imageInputRef.current?.click()}
              data-testid="upload-shelf-photo-btn"
              className="rounded-lg font-semibold shadow-elevation-2 flex items-center gap-1.5 min-h-[42px] justify-center text-xs whitespace-nowrap"
            >
              <UploadCloud size={15} strokeWidth={2} />
              <span>Upload Photo</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-surface/85 font-medium px-6 text-center">
          <ShelfViewfinderIllustration className="w-24 h-20 mb-3 text-surface/85" />
          <span className="font-display text-base font-semibold text-surface">
            Take or Drop a Bookshelf Photo
          </span>
          <p className="font-sans text-xs text-surface/75 mt-1 max-w-xs">
            Photograph spines straight-on or drag and drop an image file here.
          </p>
          <div className="mt-5 flex flex-col sm:flex-row items-center gap-2.5">
            <Button
              type="button"
              variant="default"
              onClick={() => nativeCameraInputRef.current?.click()}
              data-testid="native-phone-camera-btn"
              className="rounded-lg font-semibold shadow-lg flex items-center gap-2 min-h-[42px] whitespace-nowrap"
            >
              <Smartphone size={17} strokeWidth={1.85} />
              <span>Use Phone Camera</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => imageInputRef.current?.click()}
              data-testid="upload-shelf-photo-btn"
              className="rounded-lg font-semibold shadow-lg flex items-center gap-2 hover:bg-surface-container-low min-h-[42px] whitespace-nowrap"
            >
              <UploadCloud size={17} strokeWidth={1.85} />
              <span>Upload Photo</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
