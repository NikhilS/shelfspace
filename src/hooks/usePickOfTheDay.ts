import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {trpc, trpcVanilla} from '../lib/trpc';
import {useAuth} from '../stores/authStore';
import {useAppPermissions} from './useAppPermissions';

export interface PickSeedBook {
  title: string;
  author: string;
  primaryGenre?: string | null;
  subgenres?: string[];
}

function getLocalDateBucket(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function usePickOfTheDay(
  books: PickSeedBook[],
  currentTabOrEnabled: string | boolean = 'overview',
  scopeKey: string = 'library',
) {
  const {isOptimisticShell = false} = useAuth() ?? {};
  const {hasAiPlan} = useAppPermissions();
  const [refreshEpoch, setRefreshEpoch] = useState(0);
  const localDateBucket = getLocalDateBucket();
  const getPickOfTheDayMutation = trpc.gemini.getPickOfTheDay.useMutation();

  const isEnabled =
    typeof currentTabOrEnabled === 'boolean'
      ? currentTabOrEnabled
      : currentTabOrEnabled === 'overview';

  const query = useQuery({
    queryKey: ['pickOfTheDay', scopeKey, localDateBucket, refreshEpoch],
    enabled: books.length > 0 && isEnabled && hasAiPlan && !isOptimisticShell,
    retry: false,
    staleTime: 1000 * 60 * 60 * 24, // 24 hours
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const shuffled = [...books];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const rj = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[rj]] = [shuffled[rj], shuffled[i]];
      }
      const sample = shuffled.slice(0, 100);

      const picks = await getPickOfTheDayMutation.mutateAsync({
        books: sample.map(b => ({
          title: b.title,
          author: b.author,
          primaryGenre: b.primaryGenre || undefined,
          subgenres: b.subgenres,
        })),
      });

      let finalPick: {title: string; author: string; reason: string} | null =
        null;

      if (picks && picks.length > 0) {
        for (let i = 0; i < picks.length; i++) {
          const candidate = picks[i];
          const cTitle = (candidate.title || '').trim();
          const cAuthor = (candidate.author || '').trim();

          const alreadyExists = books.some(
            b =>
              (b.title || '').toLowerCase() === cTitle.toLowerCase() &&
              (b.author || '').toLowerCase() === cAuthor.toLowerCase(),
          );

          if (!alreadyExists) {
            finalPick = candidate;
            break;
          }
        }

        if (!finalPick) {
          finalPick = picks[0];
        }
      }

      if (finalPick) {
        let coverUrl: string | undefined = undefined;
        try {
          const result =
            await trpcVanilla.metadata.searchByTitleAndAuthor.mutate({
              title: finalPick.title,
              author: finalPick.author,
              priority: 'INTERACTIVE',
            });

          if (result && result.coverUrl) {
            coverUrl = result.coverUrl;
          }
        } catch {
          // Non-fatal error looking up cover art
        }
        return {
          title: finalPick.title,
          author: finalPick.author,
          coverUrl,
          reason: finalPick.reason,
        };
      }

      throw new Error('No recommendation found.');
    },
  });

  return {
    pickOfTheDay: query.data || null,
    isGeneratingPick: query.isFetching,
    generateNewPick: () => {
      setRefreshEpoch(prev => prev + 1);
    },
    error: query.error ? query.error.message : null,
  };
}
