import * as React from 'react';
import * as selectPrimitive from '@radix-ui/react-select';
import {Check, ChevronDown, ChevronUp} from 'lucide-react';

import {cn} from '../../lib/utils';

const Select = selectPrimitive.Root;

const SelectGroup = selectPrimitive.Group;

const SelectValue = selectPrimitive.Value;

const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof selectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof selectPrimitive.Trigger>
>(({className, children, ...props}, ref) => (
  <selectPrimitive.Trigger
    ref={ref}
    className={cn(
      'flex h-10 w-full items-center justify-between gap-2 rounded-lg border border-outline-variant/80 bg-surface px-3.5 py-2 font-sans text-sm text-on-surface shadow-2xs transition-colors ring-offset-background placeholder:text-on-surface-variant/70 hover:border-outline/60 focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1 cursor-pointer',
      className,
    )}
    {...props}
  >
    {children}
    <selectPrimitive.Icon asChild>
      <ChevronDown className="h-4 w-4 text-on-surface-variant shrink-0 transition-transform duration-150" />
    </selectPrimitive.Icon>
  </selectPrimitive.Trigger>
));
SelectTrigger.displayName = selectPrimitive.Trigger.displayName;

const SelectScrollUpButton = React.forwardRef<
  React.ElementRef<typeof selectPrimitive.ScrollUpButton>,
  React.ComponentPropsWithoutRef<typeof selectPrimitive.ScrollUpButton>
>(({className, ...props}, ref) => (
  <selectPrimitive.ScrollUpButton
    ref={ref}
    className={cn(
      'flex cursor-default items-center justify-center py-1 text-on-surface-variant',
      className,
    )}
    {...props}
  >
    <ChevronUp className="h-4 w-4" />
  </selectPrimitive.ScrollUpButton>
));
SelectScrollUpButton.displayName = selectPrimitive.ScrollUpButton.displayName;

const SelectScrollDownButton = React.forwardRef<
  React.ElementRef<typeof selectPrimitive.ScrollDownButton>,
  React.ComponentPropsWithoutRef<typeof selectPrimitive.ScrollDownButton>
>(({className, ...props}, ref) => (
  <selectPrimitive.ScrollDownButton
    ref={ref}
    className={cn(
      'flex cursor-default items-center justify-center py-1 text-on-surface-variant',
      className,
    )}
    {...props}
  >
    <ChevronDown className="h-4 w-4" />
  </selectPrimitive.ScrollDownButton>
));
SelectScrollDownButton.displayName =
  selectPrimitive.ScrollDownButton.displayName;

const SelectContent = React.forwardRef<
  React.ElementRef<typeof selectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof selectPrimitive.Content>
>(({className, children, position = 'popper', ...props}, ref) => (
  <selectPrimitive.Portal>
    <selectPrimitive.Content
      ref={ref}
      className={cn(
        'relative z-50 max-h-96 min-w-[8rem] overflow-hidden rounded-xl border border-outline-variant/80 bg-surface text-on-surface shadow-elevation-3 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
        position === 'popper' &&
          'data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1',
        className,
      )}
      position={position}
      {...props}
    >
      <SelectScrollUpButton />
      <selectPrimitive.Viewport
        className={cn(
          'p-1.5',
          position === 'popper' &&
            'h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)]',
        )}
      >
        {children}
      </selectPrimitive.Viewport>
      <SelectScrollDownButton />
    </selectPrimitive.Content>
  </selectPrimitive.Portal>
));
SelectContent.displayName = selectPrimitive.Content.displayName;

const SelectLabel = React.forwardRef<
  React.ElementRef<typeof selectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof selectPrimitive.Label>
>(({className, ...props}, ref) => (
  <selectPrimitive.Label
    ref={ref}
    className={cn(
      'py-1.5 pl-2.5 pr-8 font-sans text-xs font-semibold uppercase tracking-wider text-on-surface-variant',
      className,
    )}
    {...props}
  />
));
SelectLabel.displayName = selectPrimitive.Label.displayName;

const SelectItem = React.forwardRef<
  React.ElementRef<typeof selectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof selectPrimitive.Item>
>(({className, children, ...props}, ref) => (
  <selectPrimitive.Item
    ref={ref}
    className={cn(
      'relative flex w-full cursor-pointer select-none items-center rounded-lg py-2 pl-3 pr-8 font-sans text-sm text-on-surface outline-none transition-colors focus:bg-surface-container-high focus:text-primary data-[state=checked]:font-semibold data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
      className,
    )}
    {...props}
  >
    <span className="absolute right-2.5 flex h-3.5 w-3.5 items-center justify-center text-primary">
      <selectPrimitive.ItemIndicator>
        <Check className="h-4 w-4 stroke-[2.5]" />
      </selectPrimitive.ItemIndicator>
    </span>

    <selectPrimitive.ItemText>{children}</selectPrimitive.ItemText>
  </selectPrimitive.Item>
));
SelectItem.displayName = selectPrimitive.Item.displayName;

const SelectSeparator = React.forwardRef<
  React.ElementRef<typeof selectPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof selectPrimitive.Separator>
>(({className, ...props}, ref) => (
  <selectPrimitive.Separator
    ref={ref}
    className={cn('-mx-1 my-1 h-px bg-outline-variant/60', className)}
    {...props}
  />
));
SelectSeparator.displayName = selectPrimitive.Separator.displayName;

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
  SelectScrollUpButton,
  SelectScrollDownButton,
};
