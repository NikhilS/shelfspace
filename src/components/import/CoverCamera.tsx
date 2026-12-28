import type React from 'react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {Camera, Flashlight, Smartphone, X, ZoomIn} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '../ui/button';
import {useScreenWakeLock} from '../../hooks/useScreenWakeLock';
import {
  applyTrackTorch,
  applyTrackZoom,
  captureHighResPhotoDataUrl,
  openRearCameraStream,
  readTrackCameraCapabilities,
  type TrackCameraCapabilities,
} from '../../lib/cameraCapabilities';
import {convertBlobToResizedJpegDataUrl} from '../../lib/shareTargetStore';
import {triggerHaptics} from '../../lib/utils';

export interface CoverCameraProps {
  onCapture: (base64Image: string) => void;
  onCancel: () => void;
}

export function CoverCamera({onCapture, onCancel}: CoverCameraProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const streamReqId = useRef<number | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);

  const [isCameraActive, setIsCameraActive] = useState(false);
  const [capabilities, setCapabilities] = useState<TrackCameraCapabilities>({
    supportsTorch: false,
    zoom: null,
  });
  const [torchOn, setTorchOn] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);

  useScreenWakeLock(isCameraActive);

  const stopCamera = useCallback(() => {
    if (streamReqId.current !== null) {
      clearTimeout(streamReqId.current);
      streamReqId.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
    setTorchOn(false);
  }, []);

  const startCamera = useCallback(async () => {
    try {
      let stream: MediaStream;
      try {
        stream = await openRearCameraStream();
      } catch (err) {
        const error = err as Error;
        if (
          error.name === 'OverconstrainedError' ||
          error.name === 'NotFoundError'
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
          'Camera access denied. Allow camera permissions or choose a cover from the gallery below.',
        );
      } else {
        toast.error('Could not access camera.');
      }
    }
  }, []);

  useEffect(() => {
    void startCamera();
    return () => stopCamera();
  }, [startCamera, stopCamera]);

  const captureCover = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      toast.error('Camera stream not ready yet.');
      return;
    }
    triggerHaptics(16);
    const base64Image = await captureHighResPhotoDataUrl(
      streamRef.current,
      video,
      {
        maxDimension: 1000,
        quality: 0.84,
      },
    );
    if (!base64Image) {
      toast.error('Camera stream not ready yet.');
      return;
    }
    onCapture(base64Image);
  };

  const handleNativePhotoCapture = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    try {
      const resized = await convertBlobToResizedJpegDataUrl(file, 1000, 0.84);
      onCapture(resized);
    } catch {
      toast.error('Could not process captured cover photo.');
    } finally {
      if (nativeCameraInputRef.current) {
        nativeCameraInputRef.current.value = '';
      }
    }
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

  return (
    <div
      data-testid="cover-camera-viewfinder"
      className="w-full max-w-sm mx-auto aspect-[3/4] bg-on-surface rounded-xl overflow-hidden relative shadow-elevation-2 border border-outline-variant/30 mb-4"
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="w-full h-full object-cover"
      />
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        ref={nativeCameraInputRef}
        data-testid="cover-camera-native-input"
        onChange={e => void handleNativePhotoCapture(e)}
      />

      {isCameraActive && (capabilities.supportsTorch || capabilities.zoom) && (
        <div className="absolute top-3.5 left-3.5 z-20 flex items-center gap-1.5">
          {capabilities.zoom && (
            <button
              type="button"
              onClick={() => void handleStepZoom()}
              aria-label={`Camera zoom ${zoomLevel}x`}
              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg bg-black/70 text-white border border-white/25 text-xs font-mono tabular-nums font-semibold backdrop-blur-sm hover:bg-black/85 transition-colors cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>{zoomLevel.toFixed(1)}x</span>
            </button>
          )}
          {capabilities.supportsTorch && (
            <button
              type="button"
              onClick={() => void handleToggleTorch()}
              aria-pressed={torchOn}
              aria-label={
                torchOn ? 'Turn off flashlight' : 'Turn on flashlight'
              }
              className={`inline-flex items-center justify-center min-h-[36px] min-w-[38px] px-2.5 rounded-lg border text-xs font-sans font-semibold backdrop-blur-sm transition-colors cursor-pointer ${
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

      <div className="absolute bottom-4 left-4 right-4 flex items-center justify-center gap-2">
        {isCameraActive && (
          <Button
            type="button"
            variant="outline"
            onClick={() => void captureCover()}
            data-testid="cover-camera-capture-btn"
            className="bg-surface/95 backdrop-blur-md rounded-lg font-semibold shadow-elevation-2 flex items-center gap-2 hover:bg-surface-container-low min-h-[42px] flex-1 justify-center outline-none whitespace-nowrap"
          >
            <Camera size={17} strokeWidth={2} />
            <span>Capture Cover</span>
          </Button>
        )}
        <Button
          type="button"
          variant="default"
          onClick={() => nativeCameraInputRef.current?.click()}
          className="rounded-lg font-semibold shadow-elevation-2 flex items-center gap-1.5 min-h-[42px] px-3 justify-center text-xs whitespace-nowrap"
        >
          <Smartphone size={15} strokeWidth={2} />
          <span>Phone Camera</span>
        </Button>
      </div>

      <Button
        type="button"
        variant="outline"
        size="icon"
        onClick={onCancel}
        aria-label="Close cover camera"
        data-testid="cover-camera-cancel-btn"
        className="absolute top-3.5 right-3.5 p-2 bg-on-surface text-surface rounded-lg hover:bg-on-surface/90 hover:text-surface transition-colors shadow-md outline-none border-none h-9 w-9"
      >
        <X size={18} strokeWidth={2.5} />
      </Button>
    </div>
  );
}
