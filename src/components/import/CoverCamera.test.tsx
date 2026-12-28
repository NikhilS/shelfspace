import {beforeEach, describe, expect, it, vi} from 'vitest';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {CoverCamera} from './CoverCamera';
import * as shareTargetStore from '../../lib/shareTargetStore';

describe('CoverCamera', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(
      shareTargetStore,
      'convertBlobToResizedJpegDataUrl',
    ).mockResolvedValue('data:image/jpeg;base64,COVER_NATIVE');

    Object.defineProperty(global.navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{stop: vi.fn()}],
          getVideoTracks: () => [{stop: vi.fn()}],
        }),
      },
    });
  });

  it('activates video stream, captures cover via native phone input, and calls onCancel on close', async () => {
    const onCapture = vi.fn();
    const onCancel = vi.fn();

    render(<CoverCamera onCapture={onCapture} onCancel={onCancel} />);

    const video = await waitFor(() => {
      const v = document.querySelector('video');
      expect(v).not.toBeNull();
      expect(v!.onloadedmetadata).not.toBeNull();
      return v;
    });

    act(() => {
      video!.onloadedmetadata!(new Event('loadedmetadata'));
    });

    expect(
      await screen.findByTestId('cover-camera-capture-btn'),
    ).toBeInTheDocument();

    const nativeInput = screen.getByTestId('cover-camera-native-input');
    const photo = new File(['bytes'], 'cover.jpg', {type: 'image/jpeg'});
    fireEvent.change(nativeInput, {target: {files: [photo]}});

    await waitFor(() => {
      expect(onCapture).toHaveBeenCalledWith(
        'data:image/jpeg;base64,COVER_NATIVE',
      );
    });

    fireEvent.click(screen.getByTestId('cover-camera-cancel-btn'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
