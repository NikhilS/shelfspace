import {describe, it, expect, vi} from 'vitest';
import {
  applyTrackTorch,
  applyTrackZoom,
  createHardwareIsbnBarcodeDetector,
  readTrackCameraCapabilities,
} from './cameraCapabilities';

describe('cameraCapabilities', () => {
  it('reads torch and zoom ranges from MediaStreamTrack capabilities', () => {
    const fakeTrack = {
      getCapabilities: () => ({
        torch: true,
        zoom: {min: 1, max: 4, step: 0.2},
      }),
    };
    const fakeStream = {
      getVideoTracks: () => [fakeTrack],
    } as unknown as MediaStream;

    const caps = readTrackCameraCapabilities(fakeStream);
    expect(caps.supportsTorch).toBe(true);
    expect(caps.zoom).toEqual({min: 1, max: 4, step: 0.2});
  });

  it('applies torch and clamped zoom constraints via track.applyConstraints', async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const fakeStream = {
      getVideoTracks: () => [{applyConstraints}],
    } as unknown as MediaStream;

    const torchApplied = await applyTrackTorch(fakeStream, true);
    expect(torchApplied).toBe(true);
    expect(applyConstraints).toHaveBeenCalledWith({
      advanced: [{torch: true}],
    });

    const zoomApplied = await applyTrackZoom(fakeStream, 8, {
      min: 1,
      max: 3,
      step: 0.5,
    });
    expect(zoomApplied).toBe(true);
    expect(applyConstraints).toHaveBeenCalledWith({
      advanced: [{zoom: 3}],
    });
  });

  it('creates hardware BarcodeDetector filtered to supported EAN/UPC ISBN formats', async () => {
    let passedFormats: string[] = [];
    class FakeBarcodeDetector {
      static async getSupportedFormats(): Promise<string[]> {
        return ['qr_code', 'ean_13', 'ean_8'];
      }
      constructor(opts?: {formats?: string[]}) {
        passedFormats = opts?.formats ?? [];
      }
      async detect() {
        return [];
      }
    }

    const fakeWin = {
      BarcodeDetector: FakeBarcodeDetector,
    } as unknown as Window;

    const detector = await createHardwareIsbnBarcodeDetector(fakeWin);
    expect(detector).not.toBeNull();
    expect(passedFormats).toEqual(['ean_13', 'ean_8']);
  });
});
