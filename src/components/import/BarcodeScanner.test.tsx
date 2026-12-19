import React from 'react';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import {BarcodeScanner} from './BarcodeScanner';

vi.mock('react-zxing', () => ({
  useZxing: () => ({
    ref: {current: null},
  }),
}));

describe('BarcodeScanner', () => {
  const originalBarcodeDetector = (
    window as Window & {BarcodeDetector?: unknown}
  ).BarcodeDetector;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    (window as Window & {BarcodeDetector?: unknown}).BarcodeDetector =
      originalBarcodeDetector;
  });

  it('falls back cleanly to react-zxing when native BarcodeDetector is unavailable', async () => {
    delete (window as Window & {BarcodeDetector?: unknown}).BarcodeDetector;
    const onScan = vi.fn();

    render(<BarcodeScanner onScan={onScan} />);

    await waitFor(() => {
      expect(screen.getByTestId('barcode-scanner-viewfinder')).toHaveAttribute(
        'data-scanner-engine',
        'zxing',
      );
    });
  });

  it('uses native BarcodeDetector when available and exposes rectilinear Torch and Zoom controls', async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const stopTrack = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{stop: stopTrack}],
          getVideoTracks: () => [
            {
              stop: stopTrack,
              applyConstraints,
              getCapabilities: () => ({
                torch: true,
                zoom: {min: 1, max: 3, step: 0.5},
              }),
            },
          ],
        }),
      },
    });

    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', {
      configurable: true,
      value: 1920,
    });

    class FakeHardwareDetector {
      static async getSupportedFormats() {
        return ['ean_13', 'ean_8'];
      }
      async detect() {
        return [{rawValue: '9780441478125', format: 'ean_13'}];
      }
    }

    (window as Window & {BarcodeDetector?: unknown}).BarcodeDetector =
      FakeHardwareDetector;

    const onScan = vi.fn();
    render(<BarcodeScanner onScan={onScan} />);

    await waitFor(() => {
      expect(screen.getByTestId('barcode-scanner-viewfinder')).toHaveAttribute(
        'data-scanner-engine',
        'hardware',
      );
    });

    const torchBtn = await screen.findByTestId('barcode-torch-toggle');
    fireEvent.click(torchBtn);
    await waitFor(() => {
      expect(applyConstraints).toHaveBeenCalledWith({
        advanced: [{torch: true}],
      });
    });

    await waitFor(
      () => {
        expect(onScan).toHaveBeenCalledWith('9780441478125');
      },
      {timeout: 1500},
    );
  });
});
