import {useEffect, useRef, useState} from 'react';
import {type BookDetails} from '../../types';
import {CoverCamera} from '../../components/import/CoverCamera';
import {CoverGalleryPicker} from '../../components/book/CoverGalleryPicker';
import {MonographCoverFallback} from '../../components/book/MonographCoverFallback';
import {Camera, X, Loader2} from 'lucide-react';
import {toast} from 'sonner';
import {useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {z} from 'zod';
import {Input} from '../../components/ui/input';
import {Label} from '../../components/ui/label';
import {Button} from '../../components/ui/button';
import {Textarea} from '../../components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';
import {
  triggerHaptics,
  isDuplicateBook,
  normalizeBookDetails,
  normalizeIsbn,
} from '../../lib/utils';
import {GenreSelect} from '../../components/book/GenreSelect';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';

interface ManualEntryTabProps {
  existingBooks: BookDetails[];
  allowDuplicates: boolean;
  addBooks: (books: BookDetails[]) => Promise<BookDetails[] | void | undefined>;
  mode?: 'library' | 'reading';
  destination?: 'shelf' | 'staging';
  initialQuery?: string;
}

const manualEntrySchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(500),
  author: z.string().trim().min(1, 'Author is required').max(500),
  format: z.enum(['physical', 'digital']),
  isbn: z.string().optional(),
  primaryGenre: z.string().optional(),
  subgenres: z.array(z.string()).optional(),
  isCustomPrimary: z.boolean().optional(),
  publishedDate: z.string().optional(),
  series: z.string().max(100).optional(),
  synopsis: z.string().optional(),
});

type ManualEntryFormValues = z.infer<typeof manualEntrySchema>;

function parseSeedQuery(raw?: string): {title: string; isbn: string} {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return {title: '', isbn: ''};
  }
  const cleanIsbn = normalizeIsbn(trimmed);
  if (
    (cleanIsbn.length === 10 || cleanIsbn.length === 13) &&
    /^[0-9X]+$/.test(cleanIsbn)
  ) {
    return {title: '', isbn: cleanIsbn};
  }
  return {title: trimmed, isbn: ''};
}

export function ManualEntryTab({
  existingBooks,
  allowDuplicates,
  addBooks,
  mode = 'library',
  destination = 'shelf',
  initialQuery = '',
}: ManualEntryTabProps) {
  const isOnline = useOnlineStatus();
  const [coverUrl, setCoverUrl] = useState<string>('');
  const [isCoverCameraActive, setIsCoverCameraActive] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const appliedSeedRef = useRef<string>('');

  const [genreData, setGenreData] = useState<{
    primaryGenre: string;
    subgenres: string[];
    isCustomPrimary: boolean;
  }>({
    primaryGenre: '',
    subgenres: [],
    isCustomPrimary: false,
  });

  const initialSeed = parseSeedQuery(initialQuery);

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    watch,
    reset,
    formState: {errors},
  } = useForm<ManualEntryFormValues>({
    resolver: zodResolver(manualEntrySchema),
    defaultValues: {
      title: initialSeed.title,
      author: '',
      isbn: initialSeed.isbn,
      primaryGenre: '',
      subgenres: [],
      isCustomPrimary: false,
      series: '',
      synopsis: '',
      publishedDate: '',
      format: 'physical',
    },
    mode: 'onTouched',
  });

  useEffect(() => {
    const trimmed = initialQuery.trim();
    if (!trimmed || appliedSeedRef.current === trimmed) {
      return;
    }
    appliedSeedRef.current = trimmed;
    const seed = parseSeedQuery(trimmed);
    if (seed.title && !getValues('title')) {
      setValue('title', seed.title);
    }
    if (seed.isbn && !getValues('isbn')) {
      setValue('isbn', seed.isbn);
    }
  }, [getValues, initialQuery, setValue]);

  const formatValue = watch('format');
  const watchedTitle = watch('title');
  const watchedAuthor = watch('author');
  const watchedIsbn = watch('isbn');
  const watchedPublishedDate = watch('publishedDate');

  const onSubmit = async (data: ManualEntryFormValues) => {
    if (!isOnline) {
      toast.error(
        "You're offline. Reconnect to the internet to add books to your shelf.",
      );
      return;
    }

    const newBook = normalizeBookDetails({
      ...data,
      coverUrl,
      primaryGenre: genreData.primaryGenre || undefined,
      subgenres: genreData.subgenres || [],
      isCustomPrimary: genreData.isCustomPrimary || false,
    });

    if (
      destination !== 'staging' &&
      !allowDuplicates &&
      isDuplicateBook(newBook, existingBooks)
    ) {
      triggerHaptics([50, 100, 50]);
      toast.info(
        `"${newBook.title}" is already ${mode === 'reading' ? 'on your reading list' : 'in this library'}.`,
      );
      return;
    }

    setIsAdding(true);
    try {
      await addBooks([newBook]);
      triggerHaptics([30, 50, 30]);
      reset({
        title: '',
        author: '',
        isbn: '',
        primaryGenre: '',
        subgenres: [],
        isCustomPrimary: false,
        series: '',
        synopsis: '',
        publishedDate: '',
        format: 'physical',
      });
      setCoverUrl('');
      setGenreData({
        primaryGenre: '',
        subgenres: [],
        isCustomPrimary: false,
      });
    } catch {
      triggerHaptics([50, 100, 50]);
    } finally {
      setIsAdding(false);
    }
  };

  return (
    <div className="w-full max-w-3xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5 p-4 rounded-xl bg-surface-container-low/50 border border-outline-variant/45">
        {isCoverCameraActive ? (
          <CoverCamera
            onCapture={base64Image => {
              setCoverUrl(base64Image);
              setIsCoverCameraActive(false);
            }}
            onCancel={() => setIsCoverCameraActive(false)}
          />
        ) : (
          <div className="flex flex-col items-center gap-2.5 shrink-0">
            <div className="relative">
              {coverUrl ? (
                <>
                  <img
                    src={coverUrl}
                    alt="Selected book cover"
                    className="w-28 h-42 object-cover rounded-lg shadow-elevation-1 border border-outline-variant/50"
                    referrerPolicy="no-referrer"
                  />
                  <Button
                    type="button"
                    variant="destructive"
                    size="icon"
                    onClick={() => setCoverUrl('')}
                    data-testid="manual-remove-cover-btn"
                    className="absolute -top-2.5 -right-2.5 h-7 w-7 min-w-[28px] min-h-[28px] p-0 bg-error text-on-error rounded-lg shadow-md"
                    aria-label="Remove cover photo"
                  >
                    <X size={14} strokeWidth={2.5} />
                  </Button>
                </>
              ) : (
                <MonographCoverFallback
                  title={watchedTitle || 'Untitled Edition'}
                  author={watchedAuthor || 'Author'}
                  publishedYear={watchedPublishedDate}
                  variant="compact"
                  className="w-28 h-42 rounded-lg"
                />
              )}
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsCoverCameraActive(true)}
              data-testid="manual-open-cover-camera-btn"
              className="rounded-lg h-8 px-3 text-xs font-sans font-semibold gap-1.5"
            >
              <Camera size={14} strokeWidth={2} />
              <span>{coverUrl ? 'Retake Photo' : 'Take Cover Photo'}</span>
            </Button>
          </div>
        )}

        <div className="flex-1 w-full min-w-0">
          <CoverGalleryPicker
            title={watchedTitle}
            author={watchedAuthor}
            isbn={watchedIsbn}
            activeCoverUrl={coverUrl}
            onSelectCover={url => setCoverUrl(url)}
          />
        </div>
      </div>

      <form
        onSubmit={e => void handleSubmit(onSubmit)(e)}
        className="space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label
              htmlFor="title"
              className="text-xs font-sans font-semibold text-on-surface"
            >
              Title <span aria-hidden="true">*</span>
            </Label>
            <Input
              id="title"
              required
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? 'manual-title-error' : undefined}
              placeholder="e.g., The Left Hand of Darkness"
              className="h-10 rounded-lg bg-surface-container-low border-outline-variant/70 font-medium"
              {...register('title')}
            />
            {errors.title && (
              <p
                id="manual-title-error"
                role="alert"
                className="text-xs text-error"
              >
                {errors.title.message}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label
              htmlFor="author"
              className="text-xs font-sans font-semibold text-on-surface"
            >
              Author <span aria-hidden="true">*</span>
            </Label>
            <Input
              id="author"
              required
              aria-invalid={Boolean(errors.author)}
              aria-describedby={
                errors.author ? 'manual-author-error' : undefined
              }
              placeholder="e.g., Ursula K. Le Guin"
              className="h-10 rounded-lg bg-surface-container-low border-outline-variant/70 font-medium"
              {...register('author')}
            />
            {errors.author && (
              <p
                id="manual-author-error"
                role="alert"
                className="text-xs text-error"
              >
                {errors.author.message}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label
              htmlFor="series"
              className="text-xs font-sans font-semibold text-on-surface"
            >
              Series
            </Label>
            <Input
              id="series"
              placeholder="Optional series name"
              className="h-10 rounded-lg bg-surface-container-low border-outline-variant/70 font-medium"
              {...register('series')}
            />
          </div>
          <div className="space-y-1.5">
            <Label
              htmlFor="isbn"
              className="text-xs font-sans font-semibold text-on-surface"
            >
              ISBN
            </Label>
            <Input
              id="isbn"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              placeholder="10- or 13-digit ISBN"
              className="h-10 rounded-lg bg-surface-container-low border-outline-variant/70 font-mono text-sm"
              {...register('isbn')}
            />
          </div>
        </div>

        <div className="p-4 bg-surface-container-low/45 border border-outline-variant/45 rounded-xl">
          <GenreSelect
            primaryGenre={genreData.primaryGenre}
            subgenres={genreData.subgenres}
            isCustomPrimary={genreData.isCustomPrimary}
            onChange={val => {
              setGenreData(val);
              setValue('primaryGenre', val.primaryGenre);
              setValue('subgenres', val.subgenres);
              setValue('isCustomPrimary', val.isCustomPrimary);
            }}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label
              htmlFor="publishedDate"
              className="text-xs font-sans font-semibold text-on-surface"
            >
              Published Year or Date
            </Label>
            <Input
              id="publishedDate"
              placeholder="e.g., 1969 or 1969-03-01"
              className="h-10 rounded-lg bg-surface-container-low border-outline-variant/70 font-mono text-sm"
              {...register('publishedDate')}
            />
          </div>
          <div className="space-y-1.5">
            <Label
              htmlFor="manual-format-select"
              className="text-xs font-sans font-semibold text-on-surface"
            >
              Format
            </Label>
            <Select
              value={formatValue}
              onValueChange={(val: 'physical' | 'digital') =>
                setValue('format', val)
              }
            >
              <SelectTrigger
                id="manual-format-select"
                className="w-full h-10 bg-surface-container-low border-outline-variant/70 rounded-lg px-3.5 font-medium"
              >
                <SelectValue placeholder="Select format" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="physical">Physical Book</SelectItem>
                <SelectItem value="digital">Digital / E-Book</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label
            htmlFor="synopsis"
            className="text-xs font-sans font-semibold text-on-surface"
          >
            Synopsis
          </Label>
          <Textarea
            id="synopsis"
            placeholder="Optional summary or edition notes…"
            className="w-full bg-surface-container-low border-outline-variant/70 rounded-lg px-3.5 py-2.5 text-on-surface font-sans text-sm min-h-[110px] resize-y"
            {...register('synopsis')}
          />
        </div>

        <div className="pt-2 flex justify-end">
          <Button
            type="submit"
            disabled={isAdding || !isOnline}
            title={!isOnline ? 'Cannot add book while offline' : undefined}
            className="w-full sm:w-auto sm:min-w-[220px] rounded-lg h-11 px-6 text-sm font-sans font-semibold shadow-elevation-1 disabled:opacity-50"
          >
            {isAdding ? (
              <Loader2
                className="animate-spin mr-2"
                size={18}
                strokeWidth={2.25}
              />
            ) : null}
            {isAdding
              ? destination === 'staging'
                ? 'Staging Book…'
                : 'Adding Book…'
              : !isOnline
                ? 'Offline (Reconnect to Save)'
                : mode === 'reading'
                  ? 'Add to Reading List'
                  : destination === 'staging'
                    ? 'Stage Book for Review'
                    : 'Add Book to Library'}
          </Button>
        </div>
      </form>
    </div>
  );
}
