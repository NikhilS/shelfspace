import {useCallback, useEffect, useState} from 'react';
import {AnimatePresence, m} from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  BookOpen,
  Camera,
  Check,
  Compass,
  Globe,
  Library,
  Sparkles,
  X as XIcon,
} from 'lucide-react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';
import {Button} from '../../components/ui/button';
import {
  LaunchpadExLibrisPlateIllustration,
  LiteraryAtlasPlateIllustration,
  ReadingSalonPlateIllustration,
  ShelfCameraScanPlateIllustration,
} from '../../components/ui/onboarding-spot-illustrations';
import {EDITORIAL_EASE, usePrefersReducedMotion} from '../../lib/motion';
import {
  UsernameClaimFlow,
  type ClaimedUsernameResult,
} from '../../components/account/UsernameClaimFlow';

export interface WelcomeOnboardingDialogProps {
  isOpen: boolean;
  readerName?: string;
  isOnline?: boolean;
  claimedUsername?: string | null;
  onUsernameClaimed?: (result: ClaimedUsernameResult) => void;
  onDismiss: () => void;
  onCreateLibrary: () => void;
  onTrackBook: (defaultShelf: 'want_to_read' | 'reading' | 'finished') => void;
}

interface SlideDefinition {
  id: string;
  stepLabel: string;
  eyebrow: string;
  title: string;
  description: string;
  highlights: Array<{
    icon: typeof BookOpen;
    title: string;
    detail: string;
  }>;
}

const TOUR_SLIDES: readonly SlideDefinition[] = [
  {
    id: 'reading-salon',
    stepLabel: '01 / 04',
    eyebrow: 'Personal Reading Room',
    title: 'A quiet home for your reading life',
    description:
      'Keep what is on your nightstand, what you want to read next, and every volume you finish in one tactile literary space—across your own bookshelves and shared family collections.',
    highlights: [
      {
        icon: BookOpen,
        title: 'Nightstand & Up Next Queue',
        detail:
          'Track books you own or borrow, rate in one tap, and build an interactive bedside stack of finished reads.',
      },
      {
        icon: Library,
        title: 'Owned & Shared Home Shelves',
        detail:
          'Invite family or friends as editors or viewers while keeping everyone’s personal reading status separate.',
      },
    ],
  },
  {
    id: 'catalog-shelves',
    stepLabel: '02 / 04',
    eyebrow: 'Effortless Cataloging',
    title: 'Catalog an entire bookshelf in seconds',
    description:
      'Skip tedious manual entry. Photograph a physical shelf and let optical spine detection extract every title, or add books individually whenever inspiration strikes.',
    highlights: [
      {
        icon: Camera,
        title: 'Bookshelf Photo & ISBN Barcode Scan',
        detail:
          'Snap a shelf photo, scan barcodes, search global catalogs, or import a Goodreads / CSV archive in one batch.',
      },
      {
        icon: Sparkles,
        title: 'Automatic Literary Enrichment',
        detail:
          'Every book is enriched in the background with archival covers, synopses, author bios, story places, and historical eras.',
      },
    ],
  },
  {
    id: 'literary-atlas',
    stepLabel: '03 / 04',
    eyebrow: 'Interactive Perspectives',
    title: 'Explore your books across space, time & theme',
    description:
      'As your shelves grow, book(ish) turns your collection into living visual maps and surfaces forgotten gems waiting on your shelves.',
    highlights: [
      {
        icon: Globe,
        title: 'World Map, Timeline & Constellations',
        detail:
          'Travel across real-world story settings, chronological eras, and connected thematic neighborhoods.',
      },
      {
        icon: Compass,
        title: 'Have You Read It? & Tailored Picks',
        detail:
          'Flip rapidly through unread shelf books to catch up your history without skewing recent-read dates.',
      },
    ],
  },
];

export function WelcomeOnboardingDialog({
  isOpen,
  readerName = 'Reader',
  isOnline = true,
  claimedUsername = null,
  onUsernameClaimed,
  onDismiss,
  onCreateLibrary,
  onTrackBook,
}: WelcomeOnboardingDialogProps) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [isClaimingUsername, setIsClaimingUsername] = useState(false);
  const [localClaimedUsername, setLocalClaimedUsername] = useState<
    string | null
  >(null);
  const reducedMotion = usePrefersReducedMotion();
  const totalSlides = 4;
  const isFinalSlide = slideIndex === totalSlides - 1;
  const activeUsername = claimedUsername || localClaimedUsername;

  useEffect(() => {
    if (isOpen) {
      setSlideIndex(0);
      setIsClaimingUsername(false);
    }
  }, [isOpen]);

  const goNext = useCallback(() => {
    setSlideIndex(prev => Math.min(totalSlides - 1, prev + 1));
  }, []);

  const goPrev = useCallback(() => {
    setSlideIndex(prev => Math.max(0, prev - 1));
  }, []);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        goNext();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goPrev();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, goNext, goPrev]);

  const renderIllustration = (idx: number) => {
    const plateClass = 'w-full max-w-[176px] sm:max-w-[216px] h-auto';
    switch (idx) {
      case 0:
        return <ReadingSalonPlateIllustration className={plateClass} />;
      case 1:
        return <ShelfCameraScanPlateIllustration className={plateClass} />;
      case 2:
        return <LiteraryAtlasPlateIllustration className={plateClass} />;
      default:
        return <LaunchpadExLibrisPlateIllustration className={plateClass} />;
    }
  };

  const activeSlide = !isFinalSlide ? TOUR_SLIDES[slideIndex] : null;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={open => {
        if (!open) {
          onDismiss();
        }
      }}
    >
      <DialogContent
        data-testid="welcome-onboarding-dialog"
        showCloseButton={false}
        showDragHandle={false}
        onOpenAutoFocus={e => e.preventDefault()}
        className="w-full sm:max-w-[540px] p-0 max-sm:p-0 max-sm:pb-0 max-sm:max-h-[88dvh] gap-0 flex flex-col max-h-[88dvh] sm:max-h-[90dvh] overflow-hidden bg-surface border border-outline-variant/75 rounded-t-2xl sm:rounded-2xl"
      >
        {/* Pinned Top Header Row (Mobile drag bar + aligned step counter & close button) */}
        <div className="shrink-0 bg-surface-container-low/95 border-b border-outline-variant/40">
          <div
            data-testid="dialog-sheet-drag-handle"
            aria-hidden="true"
            className="w-full pt-2.5 pb-0.5 sm:hidden flex items-center justify-center"
          >
            <div className="w-10 h-1 rounded-full bg-outline-variant/75" />
          </div>

          <div className="flex items-center justify-between px-5 sm:px-6 py-2.5 sm:py-3">
            <span className="font-mono tabular-nums text-[11px] font-semibold tracking-wider text-tertiary uppercase">
              {isFinalSlide ? '04 / 04' : activeSlide?.stepLabel}
            </span>

            <DialogClose
              aria-label="Close"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 cursor-pointer"
            >
              <XIcon className="w-4 h-4" />
            </DialogClose>
          </div>
        </div>

        {/* Scrollable Middle Region (Art Stage + Slide Copy + Cards) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {/* Warm Art Stage */}
          <div className="bg-gradient-to-b from-surface-container-low/95 via-surface-container-low/55 to-surface px-5 sm:px-6 pt-2 pb-4 border-b border-outline-variant/45 flex items-center justify-center min-h-[124px] sm:min-h-[148px]">
            <AnimatePresence mode="wait" initial={false}>
              <m.div
                key={`plate-${slideIndex}`}
                initial={
                  reducedMotion ? false : {opacity: 0, y: 5, scale: 0.98}
                }
                animate={{opacity: 1, y: 0, scale: 1}}
                exit={
                  reducedMotion ? undefined : {opacity: 0, y: -4, scale: 0.98}
                }
                transition={{duration: 0.18, ease: EDITORIAL_EASE}}
                className="w-full flex items-center justify-center"
              >
                {renderIllustration(slideIndex)}
              </m.div>
            </AnimatePresence>
          </div>

          {/* Narrative & Launchpad Body */}
          <div className="px-5 sm:px-6 py-4 sm:py-5">
            <AnimatePresence mode="wait" initial={false}>
              <m.div
                key={`content-${slideIndex}`}
                initial={reducedMotion ? false : {opacity: 0, x: 8}}
                animate={{opacity: 1, x: 0}}
                exit={reducedMotion ? undefined : {opacity: 0, x: -8}}
                transition={{duration: 0.16, ease: EDITORIAL_EASE}}
                className="space-y-4"
              >
                {!isFinalSlide && activeSlide ? (
                  <>
                    <DialogHeader className="space-y-1.5">
                      <span className="metadata-eyebrow text-tertiary">
                        {activeSlide.eyebrow}
                      </span>
                      <DialogTitle className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-on-surface text-balance">
                        {slideIndex === 0 &&
                        readerName &&
                        readerName !== 'Reader'
                          ? `Welcome to book(ish), ${readerName}`
                          : activeSlide.title}
                      </DialogTitle>
                      <DialogDescription className="font-sans text-xs sm:text-sm text-on-surface-variant leading-relaxed text-pretty">
                        {activeSlide.description}
                      </DialogDescription>
                    </DialogHeader>

                    <div className="grid grid-cols-1 gap-2.5 pt-0.5">
                      {activeSlide.highlights.map(item => {
                        const Icon = item.icon;
                        return (
                          <div
                            key={item.title}
                            className="flex items-start gap-3 p-3 rounded-xl bg-surface-container-low/75 border border-outline-variant/45"
                          >
                            <div className="w-8 h-8 rounded-lg bg-surface border border-outline-variant/60 flex items-center justify-center shrink-0 text-tertiary mt-0.5">
                              <Icon className="w-4 h-4" strokeWidth={1.85} />
                            </div>
                            <div className="min-w-0 space-y-0.5">
                              <h3 className="font-display text-xs sm:text-sm font-semibold text-on-surface">
                                {item.title}
                              </h3>
                              <p className="font-sans text-xs text-on-surface-variant leading-relaxed text-pretty">
                                {item.detail}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <>
                    <DialogHeader className="space-y-1.5">
                      <span className="metadata-eyebrow text-tertiary">
                        Ready to Begin
                      </span>
                      <DialogTitle className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-on-surface text-balance">
                        How would you like to start?
                      </DialogTitle>
                      <DialogDescription className="font-sans text-xs sm:text-sm text-on-surface-variant leading-relaxed text-pretty">
                        Pick a first step below—or explore your Reading Room at
                        your own pace. You can replay this tour anytime from
                        your profile menu.
                      </DialogDescription>
                    </DialogHeader>

                    <div className="grid grid-cols-1 gap-2.5 pt-0.5">
                      {/* Optional One-Time Public Username Claim */}
                      {activeUsername ? (
                        <div
                          data-testid="welcome-claimed-username-badge"
                          className="flex items-center gap-2.5 p-3 rounded-xl bg-surface-container-low/80 border border-outline-variant/55"
                        >
                          <div className="w-8 h-8 rounded-lg bg-surface border border-outline-variant/60 text-success flex items-center justify-center shrink-0">
                            <Check className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <span className="font-display text-xs font-semibold text-on-surface block">
                              Personal URL ready
                            </span>
                            <span className="font-mono text-xs text-primary truncate block">
                              bookish.ai.studio/@{activeUsername}
                            </span>
                          </div>
                        </div>
                      ) : isClaimingUsername ? (
                        <UsernameClaimFlow
                          compact
                          onClaimed={result => {
                            setLocalClaimedUsername(result.username);
                            setIsClaimingUsername(false);
                            onUsernameClaimed?.(result);
                          }}
                          onCancel={() => setIsClaimingUsername(false)}
                        />
                      ) : (
                        <button
                          type="button"
                          data-testid="welcome-claim-username-trigger"
                          disabled={!isOnline}
                          onClick={() => setIsClaimingUsername(true)}
                          className="group w-full text-left p-3 rounded-xl bg-surface-container-low/65 hover:bg-surface-container border border-dashed border-outline-variant/80 hover:border-primary/50 transition-all flex items-center justify-between gap-3 cursor-pointer disabled:opacity-50"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-surface border border-outline-variant/70 text-primary flex items-center justify-center shrink-0 mt-0.5">
                              <AtSign className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <span className="font-display text-xs sm:text-sm font-semibold text-on-surface block group-hover:text-primary transition-colors">
                                Claim Your @username{' '}
                                <span className="font-sans font-normal text-on-surface-variant">
                                  (optional)
                                </span>
                              </span>
                              <span className="font-sans text-xs text-on-surface-variant leading-snug block mt-0.5">
                                Choose a one-time personal URL like{' '}
                                <span className="font-mono text-on-surface">
                                  /@you
                                </span>{' '}
                                — or set it later in your profile.
                              </span>
                            </div>
                          </div>
                          <ArrowRight className="w-4 h-4 text-on-surface-variant group-hover:text-primary group-hover:translate-x-0.5 transition-all shrink-0" />
                        </button>
                      )}

                      <button
                        type="button"
                        data-testid="welcome-action-create-library"
                        disabled={!isOnline}
                        onClick={onCreateLibrary}
                        className="group w-full text-left p-3.5 rounded-xl bg-surface-container-low/80 hover:bg-surface-container border border-outline-variant/65 hover:border-tertiary/50 transition-all flex items-center justify-between gap-3 cursor-pointer disabled:opacity-50"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-lg bg-primary text-on-primary flex items-center justify-center shrink-0 mt-0.5">
                            <Camera className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <span className="font-display text-sm font-semibold text-on-surface block group-hover:text-primary transition-colors">
                              Create Your First Home Library
                            </span>
                            <span className="font-sans text-xs text-on-surface-variant leading-snug block mt-0.5">
                              Catalog a physical or digital shelf via photo,
                              ISBN scan, search, or CSV.
                            </span>
                          </div>
                        </div>
                        <ArrowRight className="w-4 h-4 text-on-surface-variant group-hover:text-primary group-hover:translate-x-0.5 transition-all shrink-0" />
                      </button>

                      <button
                        type="button"
                        data-testid="welcome-action-track-book"
                        disabled={!isOnline}
                        onClick={() => onTrackBook('reading')}
                        className="group w-full text-left p-3.5 rounded-xl bg-surface-container-low/80 hover:bg-surface-container border border-outline-variant/65 hover:border-tertiary/50 transition-all flex items-center justify-between gap-3 cursor-pointer disabled:opacity-50"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-lg bg-surface border border-outline-variant/70 text-tertiary flex items-center justify-center shrink-0 mt-0.5">
                            <BookOpen className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <span className="font-display text-sm font-semibold text-on-surface block group-hover:text-primary transition-colors">
                              Track a Book You&apos;re Reading
                            </span>
                            <span className="font-sans text-xs text-on-surface-variant leading-snug block mt-0.5">
                              Log what&apos;s on your nightstand right now or a
                              favorite book you&apos;ve finished.
                            </span>
                          </div>
                        </div>
                        <ArrowRight className="w-4 h-4 text-on-surface-variant group-hover:text-primary group-hover:translate-x-0.5 transition-all shrink-0" />
                      </button>

                      <button
                        type="button"
                        data-testid="welcome-action-explore"
                        onClick={onDismiss}
                        className="w-full text-center py-2.5 px-4 rounded-lg font-sans text-xs font-semibold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer min-h-[40px]"
                      >
                        Explore Your Reading Room First
                      </button>
                    </div>
                  </>
                )}
              </m.div>
            </AnimatePresence>
          </div>
        </div>

        {/* Pinned Bottom Controls & Step Indicators (never clipped on mobile) */}
        <div className="shrink-0 border-t border-outline-variant/50 bg-surface px-5 sm:px-6 py-3 pb-[max(0.875rem,env(safe-area-inset-bottom,0px))] flex items-center justify-between gap-3">
          <div
            className="flex items-center gap-1"
            role="group"
            aria-label="Onboarding tour steps"
          >
            {[0, 1, 2, 3].map(idx => {
              const isActive = idx === slideIndex;
              const label =
                idx < TOUR_SLIDES.length
                  ? TOUR_SLIDES[idx].eyebrow
                  : 'Ready to Begin';
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSlideIndex(idx)}
                  aria-label={`Step ${idx + 1} of ${totalSlides}: ${label}`}
                  aria-current={isActive ? 'step' : undefined}
                  className="py-2 px-1 flex items-center justify-center cursor-pointer"
                >
                  <span
                    className={`block h-1.5 rounded-full transition-all ${
                      isActive
                        ? 'w-6 bg-tertiary'
                        : 'w-2 bg-outline-variant hover:bg-on-surface-variant/60'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isFinalSlide && (
              <button
                type="button"
                data-testid="welcome-skip-btn"
                onClick={onDismiss}
                className="px-3 min-h-[38px] rounded-lg font-sans text-xs font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors cursor-pointer"
              >
                Skip
              </button>
            )}

            {slideIndex > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={goPrev}
                className="min-h-[38px] px-3 rounded-lg font-sans text-xs font-semibold gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </Button>
            )}

            {!isFinalSlide && (
              <Button
                type="button"
                size="sm"
                data-testid="welcome-next-btn"
                onClick={goNext}
                className="min-h-[38px] px-4 rounded-lg font-sans text-xs font-semibold gap-1.5"
              >
                <span>Next</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
