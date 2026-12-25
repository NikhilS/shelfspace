import * as React from 'react';
import {Search, X} from 'lucide-react';
import {Input} from '@/components/ui/input';
import {cn} from '@/lib/utils';

export interface SearchInputProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type'
> {
  value: string;
  onValueChange: (value: string) => void;
  containerClassName?: string;
  inputClassName?: string;
  clearLabel?: string;
}

/**
 * Unified Warm Archival Studio search field with leading search icon,
 * clear button when non-empty, and Escape-to-clear keyboard behavior.
 */
export const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  (
    {
      value,
      onValueChange,
      placeholder = 'Search…',
      containerClassName,
      inputClassName,
      className,
      clearLabel = 'Clear search',
      onKeyDown,
      ...rest
    },
    ref,
  ) => {
    const internalRef = React.useRef<HTMLInputElement | null>(null);

    const assignRef = (node: HTMLInputElement | null) => {
      internalRef.current = node;
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    };

    const handleClear = () => {
      onValueChange('');
      internalRef.current?.focus();
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Escape' && value) {
        event.preventDefault();
        event.stopPropagation();
        onValueChange('');
        return;
      }
      onKeyDown?.(event);
    };

    return (
      <div className={cn('relative w-full', containerClassName)}>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-variant z-10"
        />
        <Input
          ref={assignRef}
          type="search"
          value={value}
          onChange={e => onValueChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={cn(
            'w-full pl-9 pr-8 bg-surface-container-low border-outline-variant/70 rounded-lg text-sm [&::-webkit-search-cancel-button]:hidden',
            inputClassName,
            className,
          )}
          {...rest}
        />
        {value.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            aria-label={clearLabel}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer z-10"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  },
);
SearchInput.displayName = 'SearchInput';
