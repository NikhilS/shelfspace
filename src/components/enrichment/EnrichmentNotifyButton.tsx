import {Bell, BellRing} from 'lucide-react';
import {useEffect, useState} from 'react';
import {toast} from 'sonner';
import {
  enableEnrichmentNotifications,
  getEnrichmentNotificationPermission,
  isEnrichmentNotificationEnabled,
  isEnrichmentNotificationSupported,
  setEnrichmentNotificationEnabled,
  subscribeEnrichmentNotificationPref,
} from '../../lib/enrichmentNotifications';
import {cn} from '../../lib/utils';

export interface EnrichmentNotifyButtonProps {
  readonly className?: string;
}

export function EnrichmentNotifyButton({
  className,
}: EnrichmentNotifyButtonProps) {
  const supported = isEnrichmentNotificationSupported();
  const [enabled, setEnabled] = useState(() =>
    isEnrichmentNotificationEnabled(),
  );
  const [permission, setPermission] = useState(() =>
    getEnrichmentNotificationPermission(),
  );

  useEffect(() => {
    setEnabled(isEnrichmentNotificationEnabled());
    setPermission(getEnrichmentNotificationPermission());
    return subscribeEnrichmentNotificationPref(() => {
      setEnabled(isEnrichmentNotificationEnabled());
      setPermission(getEnrichmentNotificationPermission());
    });
  }, []);

  if (!supported || permission === 'denied') {
    return null;
  }

  const handleClick = async () => {
    if (enabled) {
      setEnrichmentNotificationEnabled(false);
      toast.info('Background completion alert turned off');
      return;
    }
    const res = await enableEnrichmentNotifications();
    setPermission(res.permission);
    if (res.granted) {
      toast.success(
        'We will notify you if this update finishes while book(ish) is in the background',
      );
    } else if (res.permission === 'denied') {
      toast.error('Notifications are blocked in your browser settings.');
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      aria-pressed={enabled}
      data-testid="enrichment-notify-toggle-btn"
      title={
        enabled
          ? 'Background completion alert active'
          : 'Notify me if this finishes while in the background'
      }
      className={cn(
        'inline-flex items-center gap-1.5 min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] px-2.5 rounded-lg border text-xs font-sans font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
        enabled
          ? 'bg-primary/10 text-primary border-primary/30 font-semibold'
          : 'bg-surface text-on-surface-variant border-outline-variant/60 hover:text-on-surface hover:bg-surface-container-low',
        className,
      )}
    >
      {enabled ? (
        <BellRing className="w-3 h-3 shrink-0" aria-hidden="true" />
      ) : (
        <Bell className="w-3 h-3 shrink-0" aria-hidden="true" />
      )}
      <span>{enabled ? 'Alert On' : 'Notify When Done'}</span>
    </button>
  );
}
