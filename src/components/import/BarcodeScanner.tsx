import React, {useCallback, useEffect, useRef, useState} from 'react';
import {useZxing} from 'react-zxing';
import {Flashlight, ZoomIn} from 'lucide-react';
import {useScreenWakeLock} from '../../hooks/useScreenWakeLock';
import {
  applyTrackTorch,
  applyTrackZoom,
  createHardwareIsbnBarcodeDetector,
  HIGH_RES_REAR_VIDEO_CONSTRAINTS,
  openRearCameraStream,
  readTrackCameraCapabilities,
  type HardwareBarcodeDetectorInstance,
  type TrackCameraCapabilities,
} from '../../lib/cameraCapabilities';
import {triggerHaptics} from '../../lib/utils';

export interface BarcodeScannerProps {
  onScan: (isbn: string) => void;
  paused?: boolean;
}

const SAME_CODE_COOLDOWN_MS = 1400;
const HARDWARE_DETECT_INTERVAL_MS = 130;

export function BarcodeScanner({onScan, paused = false}: BarcodeScannerProps) {
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [useFallbackCamera, setUseFallbackCamera] = useState(false);
  const [scannerEngine, setScannerEngine] = useState<
    'probing' | 'hardware' | 'zxing'
  >('probing');
  const [capabilities, setCapabilities] = useState<TrackCameraCapabilities>({
    supportsTorch: false,
    zoom: null,
  });
  const [torchOn, setTorchOn] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);

  const hardwareVideoRef = useRef<HTMLVideoElement | null>(null);
  const hardwareStreamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<HardwareBarcodeDetectorInstance | null>(null);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const lastEmitRef = useRef<{code: string; atMs: number}>({code: '', atMs: 0});

  useScreenWakeLock(!paused && !errorMsg);

  const emitBarcode = useCallback((rawCode: string) => {
    const trimmed = rawCode.trim();
    if (!trimmed || pausedRef.current) {
      return;
    }
    const now = Date.now();
    if (
      lastEmitRef.current.code === trimmed &&
      now - lastEmitRef.current.atMs < SAME_CODE_COOLDOWN_MS
    ) {
      return;
    }
    lastEmitRef.current = {code: trimmed, atMs: now};
    triggerHaptics(18);
    onScanRef.current(trimmed);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const detector = await createHardwareIsbnBarcodeDetector();
      if (cancelled) {
        return;
      }
      if (detector) {
        detectorRef.current = detector;
        setScannerEngine('hardware');
      } else {
        setScannerEngine('zxing');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const syncCapabilitiesFromStream = useCallback(
    (stream: MediaStream | null) => {
      const nextCaps = readTrackCameraCapabilities(stream);
      setCapabilities(nextCaps);
      if (nextCaps.zoom) {
        setZoomLevel(Math.max(1, nextCaps.zoom.min));
      } else {
        setZoomLevel(1);
      }
      setTorchOn(false);
    },
    [],
  );

  // Native BarcodeDetector camera stream + frame loop
  useEffect(() => {
    if (scannerEngine !== 'hardware' || paused || Boolean(errorMsg)) {
      return undefined;
    }

    let cancelled = false;
    let detectTimerId: number | null = null;
    let isDetectingFrame = false;

    const stopHardwareStream = () => {
      if (detectTimerId !== null) {
        window.clearInterval(detectTimerId);
        detectTimerId = null;
      }
      if (hardwareStreamRef.current) {
        hardwareStreamRef.current.getTracks().forEach(track => {
          track.stop();
        });
        hardwareStreamRef.current = null;
      }
      if (hardwareVideoRef.current) {
        hardwareVideoRef.current.srcObject = null;
      }
    };

    void (async () => {
      try {
        const stream = await openRearCameraStream();
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        hardwareStreamRef.current = stream;
        syncCapabilitiesFromStream(stream);

        const videoEl = hardwareVideoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          if (typeof videoEl.play === 'function') {
            await videoEl.play().catch(() => undefined);
          }
        }

        detectTimerId = window.setInterval(() => {
          if (
            cancelled ||
            pausedRef.current ||
            isDetectingFrame ||
            !detectorRef.current ||
            !hardwareVideoRef.current
          ) {
            return;
          }
          const activeVideo = hardwareVideoRef.current;
          if (activeVideo.readyState < 2 && activeVideo.videoWidth === 0) {
            return;
          }
          isDetectingFrame = true;
          void detectorRef.current
            .detect(activeVideo)
            .then(codes => {
              if (cancelled || pausedRef.current || !Array.isArray(codes)) {
                return;
              }
              const hit = codes.find(
                item =>
                  typeof item?.rawValue === 'string' &&
                  item.rawValue.trim().length > 0,
              );
              if (hit?.rawValue) {
                emitBarcode(hit.rawValue);
              }
            })
            .catch(() => {
              // Ignore transient frame decode errors
            })
            .finally(() => {
              isDetectingFrame = false;
            });
        }, HARDWARE_DETECT_INTERVAL_MS);
      } catch (err) {
        if (cancelled) {
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        const name = err instanceof Error ? err.name : '';
        if (
          name === 'NotAllowedError' ||
          name === 'PermissionDeniedError' ||
          msg.includes('Permission')
        ) {
          setErrorMsg(
            'Could not access camera. Please check permissions and ensure your device has a camera.',
          );
        } else {
          // Fall back cleanly to ZXing if hardware stream startup fails unexpectedly
          setScannerEngine('zxing');
        }
      }
    })();

    return () => {
      cancelled = true;
      stopHardwareStream();
    };
  }, [
    scannerEngine,
    paused,
    errorMsg,
    emitBarcode,
    syncCapabilitiesFromStream,
  ]);

  const isZxingPaused =
    paused || Boolean(errorMsg) || scannerEngine !== 'zxing';

  const {ref: zxingVideoRef} = useZxing({
    constraints: useFallbackCamera
      ? {video: true}
      : {video: HIGH_RES_REAR_VIDEO_CONSTRAINTS},
    onDecodeResult(result) {
      if (!paused && result.rawValue) {
        emitBarcode(result.rawValue);
      }
    },
    onError(error: unknown) {
      if (scannerEngine !== 'zxing') {
        return;
      }
      const msg =
        typeof error === 'string'
          ? error
          : (error as Error)?.message || String(error);

      if (
        !useFallbackCamera &&
        (msg.includes('video source') ||
          msg.includes('Overconstrained') ||
          msg.includes('NotFound'))
      ) {
        setUseFallbackCamera(true);
      } else if (!errorMsg) {
        if (
          msg.includes('video source') ||
          msg.includes('Permission') ||
          msg.includes('NotFound') ||
          msg.includes('Overconstrained')
        ) {
          setErrorMsg(
            'Could not access camera. Please check permissions and ensure your device has a camera.',
          );
        } else {
          setErrorMsg(msg);
        }
      }
    },
    paused: isZxingPaused,
  });

  const getActiveStream = (): MediaStream | null => {
    if (scannerEngine === 'hardware') {
      return hardwareStreamRef.current;
    }
    const src = zxingVideoRef.current?.srcObject;
    return src && typeof (src as MediaStream).getVideoTracks === 'function'
      ? (src as MediaStream)
      : null;
  };

  const handleToggleTorch = async () => {
    const nextTorch = !torchOn;
    const applied = await applyTrackTorch(getActiveStream(), nextTorch);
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
    const applied = await applyTrackZoom(getActiveStream(), candidate, range);
    if (applied) {
      triggerHaptics(10);
      setZoomLevel(candidate);
    }
  };

  return (
    <div
      data-testid="barcode-scanner-viewfinder"
      data-scanner-engine={scannerEngine}
      className="w-full h-60 sm:h-64 bg-black rounded-xl overflow-hidden relative border-2 border-primary/50 flex items-center justify-center"
    >
      {errorMsg ? (
        <div className="p-4 text-center text-error font-bold text-sm bg-surface/90 rounded-lg backdrop-blur-sm m-4 z-20 border border-error/30">
          {errorMsg}
        </div>
      ) : (
        <>
          {scannerEngine === 'hardware' ? (
            <video
              ref={hardwareVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
          ) : (
            <video
              ref={zxingVideoRef}
              playsInline
              muted
              onLoadedMetadata={e => {
                const media = e.currentTarget.srcObject;
                if (
                  media &&
                  typeof (media as MediaStream).getVideoTracks === 'function'
                ) {
                  syncCapabilitiesFromStream(media as MediaStream);
                }
              }}
              className="w-full h-full object-cover"
            />
          )}

          <div className="absolute top-1/2 left-6 right-6 h-0.5 bg-error/75 shadow-[0_0_8px_var(--color-error)] z-10 pointer-events-none" />
          <div className="absolute top-5 bottom-5 left-10 right-10 sm:left-14 sm:right-14 border border-white/30 rounded-lg z-10 pointer-events-none" />

          {(capabilities.supportsTorch || capabilities.zoom) && (
            <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5">
              {capabilities.zoom && (
                <button
                  type="button"
                  onClick={() => void handleStepZoom()}
                  data-testid="barcode-zoom-control"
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
                  data-testid="barcode-torch-toggle"
                  aria-pressed={torchOn}
                  aria-label={
                    torchOn ? 'Turn off flashlight' : 'Turn on flashlight'
                  }
                  className={`inline-flex items-center justify-center min-h-[36px] min-w-[36px] px-2.5 rounded-lg border text-xs font-sans font-semibold backdrop-blur-sm transition-colors cursor-pointer ${
                    torchOn
                      ? 'bg-amber-400 text-stone-950 border-amber-300'
                      : 'bg-black/70 text-white border-white/25 hover:bg-black/85'
                  }`}
                >
                  <Flashlight className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
