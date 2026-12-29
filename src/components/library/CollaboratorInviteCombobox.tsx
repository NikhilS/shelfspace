import type React from 'react';
import {useId, useMemo, useRef, useState} from 'react';
import {Contact, User} from 'lucide-react';
import {Input} from '../ui/input';
import {trpc} from '../../lib/trpc';

export interface KnownContactOption {
  email: string;
  displayName?: string;
  photoURL?: string;
}

interface ContactsSelectResult {
  name?: string[];
  email?: string[];
}

interface NavigatorWithContacts extends Navigator {
  contacts?: {
    select: (
      properties: Array<'name' | 'email'>,
      options?: {multiple?: boolean},
    ) => Promise<ContactsSelectResult[]>;
  };
}

function isContactPickerSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const nav = navigator as NavigatorWithContacts;
  return (
    'contacts' in navigator &&
    'ContactsManager' in window &&
    typeof nav.contacts?.select === 'function'
  );
}

export interface CollaboratorInviteComboboxProps {
  libraryId: string;
  value: string;
  onChange: (nextEmail: string) => void;
  onBlur?: () => void;
  disabled?: boolean;
  enabled?: boolean;
  errorMessage?: string;
  hasInteracted?: boolean;
}

export function CollaboratorInviteCombobox({
  libraryId,
  value,
  onChange,
  onBlur,
  disabled = false,
  enabled = true,
  errorMessage,
  hasInteracted = false,
}: CollaboratorInviteComboboxProps) {
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const supportsDeviceContacts = useMemo(() => isContactPickerSupported(), []);

  const knownQuery = trpc.collaborators?.list?.useQuery
    ? trpc.collaborators.list.useQuery(
        {libraryId: '-', excludeLibraryId: libraryId},
        {
          enabled: Boolean(enabled && libraryId),
          staleTime: 60_000,
        },
      )
    : undefined;

  const suggestions = useMemo<KnownContactOption[]>(() => {
    const contacts = knownQuery?.data?.collaborators ?? [];
    if (contacts.length === 0) {
      return [];
    }
    const q = value.trim().toLowerCase();
    if (!q) {
      return contacts.slice(0, 6);
    }
    return contacts
      .filter(c => {
        const emailMatch = c.email.toLowerCase().includes(q);
        const nameMatch = c.displayName?.toLowerCase().includes(q);
        return (emailMatch || nameMatch) && c.email.toLowerCase() !== q;
      })
      .slice(0, 6);
  }, [knownQuery?.data?.collaborators, value]);

  const showDropdown = isOpen && !disabled && suggestions.length > 0;

  const selectSuggestion = (option: KnownContactOption) => {
    onChange(option.email);
    setIsOpen(false);
    setActiveIndex(-1);
    inputRef.current?.focus();
  };

  const handlePickDeviceContact = async () => {
    if (!supportsDeviceContacts || disabled) {
      return;
    }
    try {
      const nav = navigator as NavigatorWithContacts;
      const picked = await nav.contacts?.select(['name', 'email'], {
        multiple: false,
      });
      const firstEmail = picked?.[0]?.email?.find(
        e => typeof e === 'string' && e.trim().includes('@'),
      );
      if (firstEmail) {
        onChange(firstEmail.trim().toLowerCase());
        setIsOpen(false);
        inputRef.current?.focus();
      }
    } catch {
      // User dismissed OS contact sheet
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown) {
      if (e.key === 'ArrowDown' && suggestions.length > 0) {
        setIsOpen(true);
        setActiveIndex(0);
        e.preventDefault();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(prev => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(prev => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      const target = suggestions[activeIndex];
      if (target) {
        e.preventDefault();
        selectSuggestion(target);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      setActiveIndex(-1);
    }
  };

  const activeOptionId =
    showDropdown && activeIndex >= 0 && suggestions[activeIndex]
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0">
      <div className="relative flex items-center">
        <Input
          ref={inputRef}
          type="email"
          role="combobox"
          aria-label="Collaborator email address"
          aria-autocomplete="list"
          aria-expanded={showDropdown}
          aria-controls={showDropdown ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          aria-invalid={Boolean(hasInteracted && errorMessage)}
          autoComplete="off"
          disabled={disabled}
          value={value}
          onFocus={() => {
            setIsOpen(true);
          }}
          onBlur={e => {
            const nextFocused = e.relatedTarget as Node | null;
            if (nextFocused && containerRef.current?.contains(nextFocused)) {
              return;
            }
            setIsOpen(false);
            setActiveIndex(-1);
            onBlur?.();
          }}
          onChange={e => {
            onChange(e.target.value);
            setIsOpen(true);
            setActiveIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          placeholder="friend@email.com"
          className={`w-full bg-surface-container border-outline-variant/50 rounded-xl px-3 py-2 text-sm text-on-surface min-w-0 h-10 ${
            supportsDeviceContacts ? 'pr-9' : ''
          }`}
        />

        {supportsDeviceContacts && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => void handlePickDeviceContact()}
            title="Pick from device contacts"
            aria-label="Pick from device contacts"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-on-surface-variant hover:text-primary hover:bg-surface transition-colors cursor-pointer disabled:opacity-40"
          >
            <Contact className="w-4 h-4" />
          </button>
        )}
      </div>

      {showDropdown && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Known collaborators"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 bg-surface border border-outline-variant/60 rounded-xl shadow-elevation-3 py-1.5 max-h-52 overflow-y-auto"
        >
          <li
            role="presentation"
            className="px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-on-surface-variant select-none"
          >
            People from your shelves
          </li>
          {suggestions.map((option, idx) => {
            const isActive = idx === activeIndex;
            return (
              <li
                key={option.email}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={isActive}
                onMouseDown={e => {
                  e.preventDefault();
                  selectSuggestion(option);
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`px-3 py-2 flex items-center gap-2.5 cursor-pointer text-left transition-colors ${
                  isActive
                    ? 'bg-surface-container-high text-on-surface'
                    : 'hover:bg-surface-container text-on-surface'
                }`}
              >
                <div className="w-7 h-7 rounded-full bg-primary/10 text-primary border border-primary/20 flex items-center justify-center overflow-hidden shrink-0 text-xs font-semibold">
                  {option.photoURL ? (
                    <img
                      src={option.photoURL}
                      alt=""
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : option.displayName ? (
                    option.displayName[0]?.toUpperCase()
                  ) : (
                    <User className="w-3.5 h-3.5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  {option.displayName ? (
                    <>
                      <div className="text-xs font-sans font-semibold text-on-surface truncate">
                        {option.displayName}
                      </div>
                      <div className="text-[11px] font-sans text-on-surface-variant truncate">
                        {option.email}
                      </div>
                    </>
                  ) : (
                    <div className="text-xs font-sans font-medium text-on-surface truncate">
                      {option.email}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
