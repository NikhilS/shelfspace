import type * as React from 'react';
import {cn} from '../../lib/utils';

export function Textarea({
  className,
  ref,
  ...props
}: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      className={cn(
        'flex min-h-[60px] w-full rounded-md border border-outline-variant/80 bg-transparent px-3 py-2 text-base text-on-surface shadow-xs placeholder:text-on-surface-variant/65 focus-visible:outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        className,
      )}
      ref={ref}
      {...props}
    />
  );
}
