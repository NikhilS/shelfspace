import {Loader2, Sparkles, X} from 'lucide-react';
import {Badge} from '../../components/ui/badge';
import {Button} from '../../components/ui/button';
import {LazyMarkdown} from '../../components/ui/lazy-markdown';
import {useAppPermissions} from '../../hooks/useAppPermissions';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';

export interface AiInsightsPanelProps {
  hasAiPlan?: boolean;
  activeInsight: 'catchup' | 'similar' | null;
  insightContent: string | null;
  isGeneratingInsight: boolean;
  handleGenerateInsight: (type: 'catchup' | 'similar') => void;
  onClearInsight?: () => void;
}

/**
 * Framed AI Literary Companion section for spoiler-aware story recaps
 * and comparable book recommendations with progressive streaming markdown.
 */
export function AiInsightsPanel({
  hasAiPlan: passedHasAiPlan,
  activeInsight,
  insightContent,
  isGeneratingInsight,
  handleGenerateInsight,
  onClearInsight,
}: AiInsightsPanelProps) {
  const {hasAiPlan: contextHasAiPlan} = useAppPermissions();
  const isOnline = useOnlineStatus();
  const hasAiPlan = passedHasAiPlan ?? contextHasAiPlan;

  const buttonTooltip = !isOnline
    ? 'Unavailable while offline'
    : !hasAiPlan
      ? 'Requires AI Plan (Admin-enabled)'
      : undefined;

  return (
    <section
      aria-label="Literary Companion"
      className="border-t border-outline-variant/55 pt-6 sm:pt-7 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="metadata-eyebrow">Literary Companion</h3>
          <p className="font-sans text-xs text-on-surface-variant mt-0.5">
            On-demand story recap or curated reading recommendations
          </p>
        </div>

        {!hasAiPlan && (
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-sans font-medium bg-surface-container text-on-surface-variant border border-outline-variant/50"
            title="Requires AI Plan (Admin-enabled)"
          >
            <Sparkles
              className="w-3.5 h-3.5 text-on-surface-variant"
              aria-hidden="true"
            />
            Requires AI Plan (Admin-enabled)
          </span>
        )}
      </div>

      <div data-no-swipe="true" className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={activeInsight === 'catchup' ? 'default' : 'outline'}
          disabled={!isOnline || !hasAiPlan || isGeneratingInsight}
          title={buttonTooltip}
          onClick={() =>
            isOnline && hasAiPlan && handleGenerateInsight('catchup')
          }
          className="gap-1.5 rounded-xl font-sans text-xs font-semibold min-h-[38px] px-3.5 bg-surface data-[state=active]:bg-primary"
        >
          <Sparkles
            aria-hidden="true"
            className={`w-3.5 h-3.5 ${
              activeInsight === 'catchup' ? 'text-on-primary' : 'text-tertiary'
            }`}
          />
          <span>Catch Me Up (Spoilers)</span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant={activeInsight === 'similar' ? 'default' : 'outline'}
          disabled={!isOnline || !hasAiPlan || isGeneratingInsight}
          title={buttonTooltip}
          onClick={() =>
            isOnline && hasAiPlan && handleGenerateInsight('similar')
          }
          className="gap-1.5 rounded-xl font-sans text-xs font-semibold min-h-[38px] px-3.5 bg-surface"
        >
          <Sparkles
            aria-hidden="true"
            className={`w-3.5 h-3.5 ${
              activeInsight === 'similar' ? 'text-on-primary' : 'text-tertiary'
            }`}
          />
          <span>Other Books Like This</span>
        </Button>
      </div>

      {activeInsight && (
        <div
          className="rounded-xl border border-outline-variant/65 bg-surface p-5 sm:p-6 space-y-3 shadow-2xs"
          aria-busy={isGeneratingInsight}
        >
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-outline-variant/45">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-display text-sm font-semibold text-on-surface">
                {activeInsight === 'catchup'
                  ? 'Story Recap & Key Threads'
                  : 'Comparable Reads'}
              </span>
              {activeInsight === 'catchup' && (
                <Badge
                  variant="outline"
                  size="sm"
                  className="text-[10px] uppercase tracking-wider border-warning/35 bg-warning/12 text-warning"
                >
                  Contains Spoilers
                </Badge>
              )}
            </div>

            {onClearInsight && (
              <button
                type="button"
                data-no-swipe="true"
                data-testid="close-ai-insight-btn"
                aria-label="Close literary notes"
                onClick={onClearInsight}
                className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {isGeneratingInsight && !insightContent ? (
            <div className="flex items-center gap-3 text-on-surface-variant font-sans text-sm py-1">
              <Loader2
                className="animate-spin text-tertiary"
                size={18}
                aria-hidden="true"
              />
              <p>Putting together literary notes...</p>
            </div>
          ) : insightContent ? (
            <>
              {isGeneratingInsight && (
                <div
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-2 text-xs font-sans font-medium text-tertiary"
                >
                  <Loader2
                    className="animate-spin shrink-0"
                    size={14}
                    aria-hidden="true"
                  />
                  <span>Streaming literary notes...</span>
                </div>
              )}
              <div className="markdown-body text-sm sm:text-[15px] text-on-surface leading-relaxed max-w-[68ch]">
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
