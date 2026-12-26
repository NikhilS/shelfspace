import * as React from 'react';
import * as checkboxPrimitive from '@radix-ui/react-checkbox';
import {CheckIcon, Minus} from 'lucide-react';
import {cn} from '../../lib/utils';

const Checkbox = React.forwardRef<
  React.ElementRef<typeof checkboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof checkboxPrimitive.Root>
>(({className, ...props}, ref) => (
  <checkboxPrimitive.Root
    ref={ref}
    className={cn(
      'peer group relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-outline-variant/80 transition-colors outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-on-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-on-primary',
      className,
    )}
    {...props}
  >
    <checkboxPrimitive.Indicator
      className={cn('flex items-center justify-center text-current')}
    >
      <CheckIcon className="size-3.5 group-data-[state=indeterminate]:hidden" />
      <Minus className="size-3.5 hidden group-data-[state=indeterminate]:block" />
    </checkboxPrimitive.Indicator>
  </checkboxPrimitive.Root>
));
Checkbox.displayName = checkboxPrimitive.Root.displayName;

export {Checkbox};
