import {beforeEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {toast} from 'sonner';
import {CameraScanner} from './CameraScanner';
import * as shareTargetStore from '../../lib/shareTargetStore';

const mockExtractMutateAsync = vi.fn();

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    catalog: {
      parseShelfImage: {
        useMutation: () => ({
          mutateAsync: mockExtractMutateAsync,
        }),
      },
    },
  },
}));

describe('CameraScanner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(shareTargetStore, 'consumeStagedSharedPhoto').mockReturnValue(
      null,
    );
    vi.spyOn(
      shareTargetStore,
      'convertBlobToResizedJpegDataUrl',
    ).mockResolvedValue('data:image/jpeg;base64,RESIZED');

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

  it('automatically extracts books when a staged shared photo is waiting', async () => {
    vi.spyOn(shareTargetStore, 'consumeStagedSharedPhoto').mockReturnValue({
      dataUrl: 'data:image/jpeg;base64,SHARED',
      fileName: 'shelf.jpg',
      receivedAtMs: Date.now(),
    });
    mockExtractMutateAsync.mockResolvedValueOnce({
      books: [{title: 'Dune', author: 'Frank Herbert'}],
    });

    const onBooksExtracted = vi.fn();
    const setIsExtracting = vi.fn();

    render(
      <CameraScanner
        onBooksExtracted={onBooksExtracted}
        isExtracting={false}
        setIsExtracting={setIsExtracting}
      />,
    );

    await waitFor(() => {
      expect(mockExtractMutateAsync).toHaveBeenCalledWith({
        base64Image: 'data:image/jpeg;base64,SHARED',
        mimeType: 'image/jpeg',
      });
      expect(onBooksExtracted).toHaveBeenCalledWith([
        expect.objectContaining({title: 'Dune', author: 'Frank Herbert'}),
      ]);
    });
  });

  it('supports drag-and-drop image upload and rejects unsupported MIME types', async () => {
    mockExtractMutateAsync.mockResolvedValueOnce({
      books: [{title: 'Piranesi', author: 'Susanna Clarke'}],
    });

    const onBooksExtracted = vi.fn();
    const setIsExtracting = vi.fn();

    render(
      <CameraScanner
        onBooksExtracted={onBooksExtracted}
        isExtracting={false}
        setIsExtracting={setIsExtracting}
      />,
    );

    const dropzone = screen.getByTestId('shelf-camera-dropzone');

    // Unsupported file type
    const badFile = new File(['abc'], 'notes.txt', {type: 'text/plain'});
    fireEvent.drop(dropzone, {dataTransfer: {files: [badFile]}});
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('supported image file'),
    );
    expect(mockExtractMutateAsync).not.toHaveBeenCalled();

    // Valid JPEG drop
    const goodFile = new File(['jpegbytes'], 'shelf.jpg', {type: 'image/jpeg'});
    fireEvent.dragOver(dropzone);
    expect(
      screen.getByText('Drop Bookshelf Photo to Scan'),
    ).toBeInTheDocument();
    fireEvent.drop(dropzone, {dataTransfer: {files: [goodFile]}});

    await waitFor(() => {
      expect(mockExtractMutateAsync).toHaveBeenCalledTimes(1);
      expect(onBooksExtracted).toHaveBeenCalledWith([
        expect.objectContaining({title: 'Piranesi'}),
      ]);
    });
  });
});
