import type React from 'react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {useNavigate, useSearchParams} from 'react-router-dom';
import {Camera, Library as LibraryIcon, Plus, Search} from 'lucide-react';
import {toast} from 'sonner';
import {useAuth} from '../stores/authStore';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {useLibraries} from './reading-room/useLibraries';
import {getAccessFromLibrary} from '../lib/permissions';
import {BookLoader} from '../components/ui/loader';
import {SharedParcelIllustration} from '../components/ui/gate-spot-illustrations';
import {Button} from '../components/ui/button';
import {Input} from '../components/ui/input';
import {toTitleCase} from '../lib/utils';
import {
  consumeIncomingSharePayload,
  convertBlobToResizedJpegDataUrl,
  extractBookQueryFromSharedInput,
  stageSharedPhotoForScanner,
  type StagedSharedPhoto,
} from '../lib/shareTargetStore';
import {offlineOutboxCoordinator} from '../lib/offline-outbox';

export function ShareTargetView() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {user} = useAuth();
  const isOnline = useOnlineStatus();
  const {
    libraries,
    isLoading: isLoadingLibraries,
    createLibrary,
    isSubmitting,
  } = useLibraries();

  const [isResolvingShare, setIsResolvingShare] = useState(true);
  const [pendingPhoto, setPendingPhoto] = useState<StagedSharedPhoto | null>(
    null,
  );
  const [newLibraryName, setNewLibraryName] = useState('Home Library');
  const hasConsumedRef = useRef(false);
  const hasAutoRoutedPhotoRef = useRef(false);

  const editableLibraries = useMemo(() => {
    return libraries.filter(
      lib => getAccessFromLibrary(lib, user?.uid, user?.email).canEdit,
    );
  }, [libraries, user?.uid, user?.email]);

  useEffect(() => {
    if (!isOnline) {
      void offlineOutboxCoordinator.refreshShareTargetIndicator();
      return;
    }
    if (hasConsumedRef.current) {
      return;
    }
    hasConsumedRef.current = true;

    const resolveIncoming = async () => {
      if (searchParams.get('error') === '1') {
        toast.error('Could not read shared content. Try searching directly.');
        void navigate('/reading/add?tab=search', {replace: true});
        return;
      }

      const idbPayload = await consumeIncomingSharePayload();
      void offlineOutboxCoordinator.refreshShareTargetIndicator();
      const title = idbPayload?.title || searchParams.get('title') || '';
      const text = idbPayload?.text || searchParams.get('text') || '';
      const url = idbPayload?.url || searchParams.get('url') || '';

      if (idbPayload?.fileBlob) {
        try {
          const dataUrl = await convertBlobToResizedJpegDataUrl(
            idbPayload.fileBlob,
          );
          setPendingPhoto({
            dataUrl,
            fileName: idbPayload.fileName || 'shared-shelf.jpg',
            receivedAtMs: idbPayload.receivedAtMs,
          });
          setIsResolvingShare(false);
          return;
        } catch {
          toast.error('Could not process shared image.');
        }
      }

      const query = extractBookQueryFromSharedInput({title, text, url});
      if (query) {
        void navigate(
          `/reading/add?tab=search&q=${encodeURIComponent(query)}`,
          {replace: true},
        );
      } else {
        void navigate('/reading/add?tab=search', {replace: true});
      }
    };

    void resolveIncoming();
  }, [isOnline, navigate, searchParams]);

  useEffect(() => {
    if (
      !pendingPhoto ||
      isLoadingLibraries ||
      hasAutoRoutedPhotoRef.current ||
      editableLibraries.length !== 1
    ) {
      return;
    }
    const soleLibrary = editableLibraries[0];
    if (!soleLibrary?.id) {
      return;
    }
    hasAutoRoutedPhotoRef.current = true;
    stageSharedPhotoForScanner(pendingPhoto);
    void navigate(
      `/library/${encodeURIComponent(soleLibrary.id)}/add?tab=camera&sharedPhoto=1`,
      {replace: true},
    );
  }, [pendingPhoto, isLoadingLibraries, editableLibraries, navigate]);

  const handleSelectLibrary = (libraryId: string) => {
    if (!pendingPhoto) {
      return;
    }
    stageSharedPhotoForScanner(pendingPhoto);
    void navigate(
      `/library/${encodeURIComponent(libraryId)}/add?tab=camera&sharedPhoto=1`,
      {replace: true},
    );
  };

  const handleCreateAndScan = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!newLibraryName.trim()) {
      return;
    }
    await createLibrary(newLibraryName.trim());
  };

  if (!isOnline && !pendingPhoto) {
    return (
      <div
        className="layout-page-content max-w-md mx-auto py-16 text-center space-y-4"
        data-testid="share-target-offline-saved"
      >
        <SharedParcelIllustration className="mb-1" />
        <span className="metadata-eyebrow block">Saved for Later</span>
        <h1 className="layout-header-title">
          Shared Item Ready When You&apos;re Back Online
        </h1>
        <p className="font-sans text-sm text-on-surface-variant leading-relaxed">
          Your shared book or photo is safely saved on this device. Reconnect
          and return to this page to finish adding it to your shelf.
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => void navigate('/')}
          className="rounded-lg font-sans font-semibold"
        >
          Return to Reading Room
        </Button>
      </div>
    );
  }

  if (isResolvingShare || (pendingPhoto && isLoadingLibraries)) {
    return (
      <div
        className="layout-page-content flex flex-col items-center justify-center min-h-[60vh] gap-3"
        data-testid="share-target-loading"
      >
        <BookLoader size="lg" />
        <p className="font-sans text-sm text-on-surface-variant">
          Opening shared book details…
        </p>
      </div>
    );
  }

  if (!pendingPhoto) {
    return null;
  }

  return (
    <div
      className="layout-page-content max-w-xl mx-auto py-8 space-y-6"
      data-testid="share-target-library-picker"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <span className="metadata-eyebrow block">Shared Photo</span>
          <h1 className="layout-header-title">Choose a Shelf to Scan Into</h1>
          <p className="font-sans text-sm text-on-surface-variant">
            Pick which library should receive the books detected in your photo.
          </p>
        </div>
        <SharedParcelIllustration className="w-16 h-14 mx-0 shrink-0 hidden sm:block" />
      </div>

      <div className="p-4 rounded-xl bg-surface border border-outline-variant/50 flex items-center gap-4">
        <img
          src={pendingPhoto.dataUrl}
          alt="Shared bookshelf preview"
          referrerPolicy="no-referrer"
          className="w-20 h-20 object-cover rounded-lg border border-outline-variant/40 shrink-0"
        />
        <div className="min-w-0 flex-1">
          <div className="font-display text-sm font-semibold text-on-surface truncate">
            {pendingPhoto.fileName}
          </div>
          <p className="font-sans text-xs text-on-surface-variant mt-0.5">
            Ready to scan spines and covers into your collection.
          </p>
        </div>
      </div>

      {editableLibraries.length > 0 ? (
        <div className="space-y-2.5">
          {editableLibraries.map(lib => (
            <button
              key={lib.id}
              type="button"
              onClick={() => handleSelectLibrary(lib.id)}
              data-testid={`share-target-library-${lib.id}`}
              className="w-full flex items-center justify-between gap-3 p-3.5 rounded-lg bg-surface hover:bg-surface-container-low border border-outline-variant/50 text-left transition-colors min-h-[52px] cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center text-primary shrink-0">
                  <LibraryIcon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-sm font-semibold text-on-surface truncate">
                    {toTitleCase(lib.name)}
                  </div>
                  {typeof lib.bookCount === 'number' && (
                    <div className="font-mono tabular-nums text-xs text-on-surface-variant">
                      {lib.bookCount} {lib.bookCount === 1 ? 'book' : 'books'}
                    </div>
                  )}
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-sans font-semibold text-primary shrink-0">
                <Camera className="w-3.5 h-3.5" />
                <span>Scan Here</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <form
          onSubmit={e => void handleCreateAndScan(e)}
          className="p-5 rounded-xl bg-surface-container-low border border-outline-variant/50 space-y-3.5"
        >
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-on-surface">
              Create Your First Library
            </h2>
            <p className="font-sans text-xs text-on-surface-variant">
              Bookshelf photo scanning adds owned books to a library shelf. Name
              your shelf to continue.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <Input
              value={newLibraryName}
              onChange={e => setNewLibraryName(e.target.value)}
              placeholder="Library name"
              aria-label="Library name"
              className="flex-1 bg-surface"
            />
            <Button
              type="submit"
              disabled={isSubmitting || !newLibraryName.trim()}
              className="rounded-lg font-sans font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Create &amp; Scan</span>
            </Button>
          </div>
        </form>
      )}

      <div className="pt-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => void navigate('/reading/add?tab=search')}
          className="rounded-lg font-sans text-xs font-semibold flex items-center gap-2"
        >
          <Search className="w-3.5 h-3.5" />
          <span>Search by Title or ISBN Instead</span>
        </Button>
      </div>
    </div>
  );
}
