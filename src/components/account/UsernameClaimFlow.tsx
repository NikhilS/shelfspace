import type React from 'react';
import {useEffect, useId, useRef, useState} from 'react';
import {AlertCircle, AtSign, Check, Loader2, ShieldAlert} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from '../ui/button';
import {trpc} from '../../lib/trpc';
import {patchAuthShellUsername} from '../../lib/authTokenCache';
import {useAuth} from '../../stores/authStore';
import {useAppStore} from '../../stores/appStore';
import {buildShareableHandleUrl} from '../../lib/routes';
import {USERNAME_MAX_GRAPHEMES, validateUsername} from '../../lib/username';

export interface ClaimedUsernameResult {
  username: string;
  usernameKey: string;
  usernameClaimedAt: string;
}

export interface UsernameClaimFlowProps {
  onClaimed: (result: ClaimedUsernameResult) => void;
  onCancel?: () => void;
  compact?: boolean;
  /** Optional autoFocus when expanded from an explicit trigger button. */
  autoFocus?: boolean;
}

const AVAILABILITY_DEBOUNCE_MS = 300;

export function UsernameClaimFlow({
  onClaimed,
  onCancel,
  compact = false,
  autoFocus = true,
}: UsernameClaimFlowProps) {
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [rawInput, setRawInput] = useState('');
  const [debouncedInput, setDebouncedInput] = useState('');
  const [hasInteracted, setHasInteracted] = useState(false);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {user} = useAuth() ?? {};
  const utils = trpc.useUtils();
  const claimMutation = trpc.users.claimUsername.useMutation();

  useEffect(() => {
    if (autoFocus && !isConfirming) {
      inputRef.current?.focus();
    }
  }, [autoFocus, isConfirming]);

  useEffect(() => {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      setDebouncedInput('');
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setDebouncedInput(trimmed);
    }, AVAILABILITY_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [rawInput]);

  const localValidation = validateUsername(rawInput);
  const debouncedValidation = validateUsername(debouncedInput);
  const isWaitingForDebounce =
    rawInput.trim().length > 0 && rawInput.trim() !== debouncedInput;

  const availabilityQuery = trpc.users.checkUsernameAvailability.useQuery(
    {
      username: debouncedValidation.valid ? debouncedValidation.username : '',
    },
    {
      enabled: debouncedValidation.valid && !isWaitingForDebounce,
      staleTime: 15_000,
      retry: false,
    },
  );

  const showLocalError =
    (hasInteracted || hasAttemptedSubmit) &&
    rawInput.trim().length > 0 &&
    !localValidation.valid;

  const isCheckingAvailability =
    localValidation.valid &&
    (isWaitingForDebounce || availabilityQuery.isFetching);

  const isAvailable =
    localValidation.valid &&
    !isWaitingForDebounce &&
    availabilityQuery.data?.available === true &&
    availabilityQuery.data.username === localValidation.username;

  const availabilityError =
    localValidation.valid &&
    !isWaitingForDebounce &&
    availabilityQuery.data &&
    !availabilityQuery.data.available
      ? availabilityQuery.data.message || 'That username is already taken.'
      : localValidation.valid &&
          !isWaitingForDebounce &&
          availabilityQuery.isError
        ? 'Could not verify availability right now. Please try again.'
        : null;

  const visibleError =
    submitError ||
    (showLocalError && !localValidation.valid
      ? localValidation.message
      : null) ||
    availabilityError;

  const hasVisibleError = Boolean(visibleError);
  const previewHandle = localValidation.valid
    ? localValidation.username
    : rawInput.trim().replace(/^@+/, '');
  const showFoldedKeyHint =
    localValidation.valid &&
    localValidation.usernameKey !== localValidation.username;

  const handleContinue = (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    setHasInteracted(true);
    setSubmitError(null);

    if (!localValidation.valid || !isAvailable) {
      inputRef.current?.focus();
      return;
    }
    setIsConfirming(true);
  };

  const handleConfirmClaim = async () => {
    if (!localValidation.valid) {
      return;
    }
    setSubmitError(null);
    try {
      const result = await claimMutation.mutateAsync({
        username: localValidation.username,
      });
      useAppStore.getState().setClaimedUsername(result.username);
      patchAuthShellUsername(user?.uid, result.username, result.usernameKey);
      utils.users.getMe.setData(undefined, prev => {
        if (!prev || !prev.isAppAllowed) {
          return prev;
        }
        return {
          ...prev,
          username: result.username,
          usernameKey: result.usernameKey,
          usernameClaimedAt: result.usernameClaimedAt,
        };
      });
      void utils.users.getMe.invalidate();
      toast.success(`Claimed @${result.username}`);
      onClaimed(result);
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Could not claim that username. Please try another.';
      setSubmitError(message);
      setIsConfirming(false);
    }
  };

  if (isConfirming && localValidation.valid) {
    const shareableUrl = buildShareableHandleUrl(localValidation.username);
    return (
      <div
        data-testid="username-confirm-panel"
        className={`rounded-xl border border-outline-variant/65 bg-surface-container-low/80 space-y-3 ${
          compact ? 'p-3' : 'p-4'
        }`}
      >
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-surface border border-outline-variant/60 flex items-center justify-center text-tertiary shrink-0 mt-0.5">
            <ShieldAlert className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <h4 className="font-display text-sm font-semibold text-on-surface">
              Confirm permanent username
            </h4>
            <p className="font-sans text-xs text-on-surface-variant leading-relaxed text-pretty">
              Your username can only be chosen once and cannot be changed later.
            </p>
          </div>
        </div>

        <div className="rounded-lg bg-surface border border-outline-variant/55 px-3 py-2 space-y-1">
          <div className="metadata-eyebrow text-[10px] text-on-surface-variant">
            Your personal URL
          </div>
          <div className="font-mono text-xs sm:text-sm font-semibold text-primary break-all">
            {shareableUrl}
          </div>
          {showFoldedKeyHint && (
            <div className="font-sans text-[11px] text-on-surface-variant">
              Also reserves{' '}
              <span className="font-mono text-on-surface">
                @{localValidation.usernameKey}
              </span>{' '}
              so links work with or without accents.
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-0.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={claimMutation.isPending}
            onClick={() => setIsConfirming(false)}
            className="rounded-lg font-sans text-xs font-semibold min-h-[38px]"
          >
            Back
          </Button>
          <Button
            type="button"
            size="sm"
            data-testid="username-confirm-submit"
            disabled={claimMutation.isPending}
            onClick={() => void handleConfirmClaim()}
            className="rounded-lg font-sans text-xs font-semibold min-h-[38px] gap-1.5"
          >
            {claimMutation.isPending && (
              <Loader2
                className="w-3.5 h-3.5 animate-spin"
                aria-hidden="true"
              />
            )}
            <span>
              {claimMutation.isPending
                ? 'Claiming…'
                : `Claim @${localValidation.username}`}
            </span>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleContinue}
      noValidate
      data-testid="username-claim-form"
      className={`rounded-xl border border-outline-variant/65 bg-surface-container-low/75 space-y-2.5 ${
        compact ? 'p-3' : 'p-4'
      }`}
    >
      <div className="space-y-1">
        <label
          htmlFor={inputId}
          className="font-display text-xs sm:text-sm font-semibold text-on-surface block"
        >
          Choose your one-time @username
        </label>
        {/* Format hint placed above input so mobile keyboards never cover it */}
        <p
          id={hintId}
          className="font-sans text-[11px] text-on-surface-variant leading-relaxed"
        >
          Letters in any script, numbers, hyphens, or underscores (up to{' '}
          {USERNAME_MAX_GRAPHEMES} characters). Permanent once claimed.
        </p>
      </div>

      <div
        className={`flex items-center rounded-lg bg-surface border transition-colors focus-within:ring-2 focus-within:ring-primary/30 ${
          hasVisibleError
            ? 'border-destructive focus-within:border-destructive'
            : isAvailable
              ? 'border-success focus-within:border-success'
              : 'border-outline-variant/80 focus-within:border-primary'
        }`}
      >
        <span
          className="pl-3 pr-1.5 text-on-surface-variant font-mono text-sm select-none shrink-0 flex items-center"
          aria-hidden="true"
        >
          <AtSign className="w-3.5 h-3.5" />
        </span>
        <input
          ref={inputRef}
          id={inputId}
          name="username"
          type="text"
          value={rawInput}
          onChange={e => {
            setRawInput(e.target.value);
            setSubmitError(null);
          }}
          onBlur={() => setHasInteracted(true)}
          placeholder="nikhil"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="username"
          spellCheck={false}
          aria-invalid={hasVisibleError ? 'true' : 'false'}
          aria-describedby={hasVisibleError ? `${hintId} ${errorId}` : hintId}
          data-testid="username-claim-input"
          className="w-full min-w-0 bg-transparent py-2.5 pr-3 font-mono text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none"
        />
      </div>

      {previewHandle && (
        <div className="font-mono text-[11px] text-on-surface-variant truncate">
          bookish.ai.studio/
          <span className="text-on-surface font-semibold">
            @{previewHandle}
          </span>
        </div>
      )}

      {showFoldedKeyHint && (
        <div className="font-sans text-[11px] text-on-surface-variant">
          Reserves accent-folded handle{' '}
          <span className="font-mono text-on-surface">
            @{localValidation.usernameKey}
          </span>
          .
        </div>
      )}

      {/* Single polite live region for availability & validation feedback */}
      <div aria-live="polite" className="min-h-[18px]">
        {hasVisibleError && visibleError ? (
          <div
            id={errorId}
            className="flex items-start gap-1.5 text-xs font-sans text-destructive"
          >
            <AlertCircle
              className="w-3.5 h-3.5 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{visibleError}</span>
          </div>
        ) : isCheckingAvailability ? (
          <div className="flex items-center gap-1.5 text-xs font-sans text-on-surface-variant">
            <Loader2
              className="w-3.5 h-3.5 animate-spin shrink-0"
              aria-hidden="true"
            />
            <span>Checking availability…</span>
          </div>
        ) : isAvailable && localValidation.valid ? (
          <div
            data-testid="username-available-status"
            className="flex items-center gap-1.5 text-xs font-sans text-success font-medium"
          >
            <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>@{localValidation.username} is available</span>
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-end gap-2 pt-0.5">
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onCancel}
            className="rounded-lg font-sans text-xs font-medium min-h-[38px]"
          >
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          size="sm"
          data-testid="username-continue-btn"
          disabled={!isAvailable || isCheckingAvailability}
          className="rounded-lg font-sans text-xs font-semibold min-h-[38px]"
        >
          Continue
        </Button>
      </div>
    </form>
  );
}
