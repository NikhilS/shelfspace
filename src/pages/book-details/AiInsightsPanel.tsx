import {memo} from 'react';
import {Button} from '../../components/ui/button';
import {Loader2, Sparkles} from 'lucide-react';
import {LazyMarkdown} from '../../components/ui/lazy-markdown';
import {useBookInsights} from './useBookInsights';
import {type Book} from './useBook';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';

interface AiInsightsPanelProps {
  libraryId: string;
  book: Book;
  canEdit: boolean;
  hasAiPlan?: boolean;
  activeInsight?: 'catchup' | 'similar' | null;
  insightContent?: string | null;
  isGeneratingInsight?: boolean;
  handleGenerateInsight?: (type: 'catchup' | 'similar') => void;
}

interface ControlledAiInsightsPanelProps {
  hasAiPlan: boolean;
  isOnline: boolean;
  activeInsight: 'catchup' | 'similar' | null;
  insightContent: string | null;
  isGeneratingInsight: boolean;
  handleGenerateInsight: (type: 'catchup' | 'similar') => void;
}

function AiInsightsPanelView({
  hasAiPlan,
  isOnline,
  activeInsight,
  insightContent,
  isGeneratingInsight,
  handleGenerateInsight,
}: ControlledAiInsightsPanelProps) {
  const buttonTooltip = !isOnline
    ? 'Unavailable while offline'
    : !hasAiPlan
      ? 'Requires AI Plan (Admin-enabled)'
      : undefined;

  return (
    <section className="space-y-4">
      <div data-no-swipe="true" className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={activeInsight === 'catchup' ? 'default' : 'outline'}
          disabled={!isOnline || !hasAiPlan || isGeneratingInsight}
          title={buttonTooltip}
          onClick={() =>
            isOnline && hasAiPlan && handleGenerateInsight('catchup')
          }
          className="gap-1.5 rounded-lg font-sans text-xs font-semibold h-9 px-3.5"
        >
          <Sparkles
            className={`w-3.5 h-3.5 ${
              activeInsight === 'catchup' ? 'text-on-primary' : 'text-tertiary'
            }`}
          />
          <span>Catch Me Up (Spoilers)</span>
        </Button>
        <Button
          size="sm"
          variant={activeInsight === 'similar' ? 'default' : 'outline'}
          disabled={!isOnline || !hasAiPlan || isGeneratingInsight}
          title={buttonTooltip}
          onClick={() =>
            isOnline && hasAiPlan && handleGenerateInsight('similar')
          }
          className="gap-1.5 rounded-lg font-sans text-xs font-semibold h-9 px-3.5"
        >
          <Sparkles
            className={`w-3.5 h-3.5 ${
              activeInsight === 'similar' ? 'text-on-primary' : 'text-tertiary'
            }`}
          />
          <span>Other Books Like This</span>
        </Button>
        {!hasAiPlan && (
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-sans font-medium bg-surface-container text-on-surface-variant border border-outline-variant/50"
            title="Requires AI Plan (Admin-enabled)"
          >
            <Sparkles className="w-3.5 h-3.5 text-on-surface-variant/70" />
            Requires AI Plan (Admin-enabled)
          </span>
        )}
      </div>

      {activeInsight && (
        <div
          className="bento-card p-5 sm:p-6 space-y-3"
          aria-busy={isGeneratingInsight}
        >
          {isGeneratingInsight && !insightContent ? (
            <div className="flex items-center gap-3 text-on-surface-variant font-sans text-sm">
              <Loader2 className="animate-spin text-tertiary" size={18} />
              <p>Putting together literary notes...</p>
            </div>
          ) : insightContent ? (
            <>
              {isGeneratingInsight && (
                <div
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-2 text-xs font-sans font-medium text-tertiary pb-1 border-b border-outline-variant/45 w-full"
                >
                  <Loader2 className="animate-spin shrink-0" size={14} />
                  <span>Streaming literary notes...</span>
                </div>
              )}
              <div className="markdown-body text-sm sm:text-[15px] text-on-surface/90 leading-relaxed max-w-[70ch]">
                <LazyMarkdown>{insightContent}</LazyMarkdown>
                {isGeneratingInsight && (
                  <span
                    aria-hidden="true"
                    className="inline-block w-1.5 h-4 align-middle ml-1 rounded-xs bg-tertiary/80 motion-safe:animate-pulse"
                  />
                )}
              </div>
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}

function UncontrolledAiInsightsPanel({
  libraryId,
  book,
  canEdit,
  hasAiPlan,
  isOnline,
}: {
  libraryId: string;
  book: Book;
  canEdit: boolean;
  hasAiPlan: boolean;
  isOnline: boolean;
}) {
  const internalInsights = useBookInsights(libraryId, book, canEdit);
  return (
    <AiInsightsPanelView
      hasAiPlan={hasAiPlan}
      isOnline={isOnline}
      activeInsight={internalInsights.activeInsight}
      insightContent={internalInsights.insightContent}
      isGeneratingInsight={internalInsights.isGeneratingInsight}
      handleGenerateInsight={type =>
        void internalInsights.handleGenerateInsight(type)
      }
    />
  );
}

export const AiInsightsPanel = memo(
  ({
    libraryId,
    book,
    canEdit,
    hasAiPlan: passedHasAiPlan,
    activeInsight: passedActiveInsight,
    insightContent: passedInsightContent,
    isGeneratingInsight: passedIsGenerating,
    handleGenerateInsight: passedHandleGenerate,
  }: AiInsightsPanelProps) => {
    const {hasAiPlan: contextHasAiPlan} = useAppPermissions();
    const isOnline = useOnlineStatus();
    const hasAiPlan = passedHasAiPlan ?? contextHasAiPlan;

    // Avoid mounting a duplicate `useBookInsights` hook when controlled by `BookContent`
    if (passedHandleGenerate) {
      return (
        <AiInsightsPanelView
          hasAiPlan={hasAiPlan}
          isOnline={isOnline}
          activeInsight={passedActiveInsight ?? null}
          insightContent={passedInsightContent ?? null}
          isGeneratingInsight={Boolean(passedIsGenerating)}
          handleGenerateInsight={passedHandleGenerate}
        />
      );
    }

    return (
      <UncontrolledAiInsightsPanel
        libraryId={libraryId}
        book={book}
        canEdit={canEdit}
        hasAiPlan={hasAiPlan}
        isOnline={isOnline}
      />
    );
  },
);
