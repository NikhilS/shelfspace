import type React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  WifiOff,
} from 'lucide-react';
import {cn} from '../../lib/utils';

export type InlineNoticeBannerVariant =
  'offline' | 'warning' | 'info' | 'success' | 'error';

export interface InlineNoticeBannerProps {
  variant?: InlineNoticeBannerVariant;
  title?: React.ReactNode;
  children: React.ReactNode;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  compact?: boolean;
  className?: string;
  testId?: string;
}

const VARIANT_STYLES: Record<
  InlineNoticeBannerVariant,
  {container: string; icon: string; DefaultIcon: typeof Info}
> = {
  offline: {
    container: 'bg-warning/10 border-warning/30 text-on-warning-container',
    icon: 'text-warning',
    DefaultIcon: WifiOff,
  },
  warning: {
    container: 'bg-warning/10 border-warning/30 text-on-warning-container',
    icon: 'text-warning',
    DefaultIcon: AlertTriangle,
  },
  info: {
    container:
      'bg-surface-container-low border-outline-variant/60 text-on-surface',
    icon: 'text-primary',
    DefaultIcon: Info,
  },
  success: {
    container: 'bg-success/10 border-success/25 text-on-success-container',
    icon: 'text-success',
    DefaultIcon: CheckCircle2,
  },
  error: {
    container: 'bg-error/10 border-error/30 text-on-error-container',
    icon: 'text-error',
    DefaultIcon: AlertCircle,
  },
};

/**
 * Unified inline status, offline, warning, and confirmation banner built on semantic theme tokens.
 */
export function InlineNoticeBanner({
  variant = 'info',
  title,
  children,
  icon,
  action,
  compact = false,
  className,
  testId,
}: InlineNoticeBannerProps) {
  const {container, icon: iconColor, DefaultIcon} = VARIANT_STYLES[variant];

  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      data-testid={testId}
      className={cn(
        'border flex items-center justify-between gap-3 text-xs font-sans font-medium',
        compact ? 'px-4 py-2.5 rounded-lg' : 'px-4 py-3 rounded-xl',
        container,
        className,
      )}
    >
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        <span className={cn('shrink-0 mt-0.5 sm:mt-0', iconColor)}>
          {icon ?? <DefaultIcon className="w-4 h-4" aria-hidden="true" />}
        </span>
        <div className="min-w-0 leading-relaxed">
          {title && <strong className="font-semibold mr-1">{title}</strong>}
          <span>{children}</span>
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
