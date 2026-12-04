// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  GoogleBooksProvider,
  upgradeGoogleCoverUrl,
} from './providers/GoogleBooksProvider';
import {OpenLibraryProvider} from './providers/OpenLibraryProvider';
import {AppleBooksProvider} from './providers/AppleBooksProvider';
import {HardcoverProvider} from './providers/HardcoverProvider';
import {PenguinRandomHouseProvider} from './providers/PenguinRandomHouseProvider';
import {
  WikipediaProvider,
  sanitizeAuthorName,
} from './providers/WikipediaProvider';
import {LibraryOfCongressProvider} from './providers/LibraryOfCongressProvider';
import {InventaireWikidataProvider} from './providers/InventaireWikidataProvider';
import {LongitoodCoverProvider} from './providers/LongitoodCoverProvider';
import {
  GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH,
  canonicalBookGroupKey,
  normalizeProviderHits,
  scoreCoverCandidate,
  stitchProviderBookHits,
  verifyCatalogCoverUrl,
  type CatalogCacheEntry,
} from './catalogStitcher';
import type {CatalogSourceProvider, ProviderBookHit} from './types';

function mockJsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
    headers: new Headers(),
  } as unknown as Response;
}

describe('Catalog Providers Contract Suite', () => {
  const originalEnv = {...process.env};

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = {...originalEnv};
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('GoogleBooksProvider', () => {
    it('upgrades Google Books cover URLs cleanly', () => {
      expect(
        upgradeGoogleCoverUrl(
          'http://books.google.com/books/content?id=123&printsec=frontcover&img=1&zoom=1&edge=curl',
          2,
        ),
      ).toBe(
        'https://books.google.com/books/content?id=123&printsec=frontcover&img=1&zoom=2',
      );
      expect(upgradeGoogleCoverUrl(undefined)).toBe('');
    });

    it('falls back from isbn: lookup to raw ISBN search and normalizes hit fields', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(mockJsonResponse({items: []}))
        .mockResolvedValueOnce(
          mockJsonResponse({
            items: [
              {
                volumeInfo: {
                  title: 'Dune',
                  authors: ['Frank Herbert'],
                  industryIdentifiers: [
                    {type: 'ISBN_13', identifier: '9780441172719'},
                  ],
                  imageLinks: {
                    thumbnail:
                      'http://books.google.com/books/content?id=abc&zoom=1&edge=curl',
                  },
                  publishedDate: '1965-08-01',
                  categories: ['Fiction / Science Fiction'],
                  description: 'A sweeping desert epic on Arrakis.',
                },
              },
            ],
          }),
        );

      const provider = new GoogleBooksProvider();
      const hit = await provider.searchByIsbn('978-0-441-17271-9');

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(hit).not.toBeNull();
      expect(hit?.title).toBe('Dune');
      expect(hit?.author).toBe('Frank Herbert');
      expect(hit?.isbn).toBe('9780441172719');
      expect(hit?.coverUrl).toContain('https://books.google.com');
      expect(hit?.coverUrl).toContain('zoom=2');
      expect(hit?.additionalCovers?.length).toBeGreaterThanOrEqual(1);
    });

    it('returns empty array on non-200 query response', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        mockJsonResponse({}, false, 503),
      );
      const provider = new GoogleBooksProvider();
      const hits = await provider.searchByQuery({
        title: 'Dune',
        author: 'Frank',
      });
      expect(hits).toEqual([]);
    });
  });

  describe('OpenLibraryProvider', () => {
    it('maps cover_i, first_sentence array, and subject into a ProviderBookHit', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        mockJsonResponse({
          docs: [
            {
              title: 'The Left Hand of Darkness',
              author_name: ['Ursula K. Le Guin'],
              isbn: ['9780441478125'],
              cover_i: 823412,
              first_publish_year: 1969,
              subject: ['Science Fiction'],
              first_sentence: ['I will make my report as if I told a story.'],
            },
          ],
        }),
      );

      const provider = new OpenLibraryProvider();
      const hit = await provider.searchByIsbn('9780441478125');
      expect(hit).toMatchObject({
        providerId: 'open-library',
        title: 'The Left Hand of Darkness',
        author: 'Ursula K. Le Guin',
        coverUrl: 'https://covers.openlibrary.org/b/id/823412-L.jpg',
        publishedDate: '1969',
      });
      expect(hit?.synopsis).toContain('make my report');
    });
  });

  describe('AppleBooksProvider', () => {
    it('extracts series from trackName, upgrades artwork to 1000x1000bb, and strips HTML', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        mockJsonResponse({
          resultCount: 1,
          results: [
            {
              trackName: 'The Way of Kings (The Stormlight Archive, Book 1)',
              artistName: 'Brandon Sanderson',
              artworkUrl100: 'http://is1.mzstatic.com/image/100x100bb.jpg',
              releaseDate: '2010-08-31T07:00:00Z',
              primaryGenreName: 'Fantasy',
              description:
                '<p><b>Roshar</b> is a world of stone and storms.</p>',
            },
          ],
        }),
      );

      const provider = new AppleBooksProvider();
      const hits = await provider.searchByQuery({
        title: 'The Way of Kings',
        author: 'Brandon Sanderson',
      });
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatchObject({
        title: 'The Way of Kings',
        series: 'The Stormlight Archive, Book 1',
        coverUrl: 'https://is1.mzstatic.com/image/1000x1000bb.jpg',
        coverResolutionTier: 'ultra',
        publishedDate: '2010-08-31',
      });
      expect(hits[0].synopsis).toBe('Roshar is a world of stone and storms.');
    });
  });

  describe('HardcoverProvider', () => {
    it('is unavailable without HARDCOVER_API_KEY and parses GraphQL response when configured', async () => {
      delete process.env.HARDCOVER_API_KEY;
      const provider = new HardcoverProvider();
      expect(provider.isAvailable()).toBe(false);
      expect(await provider.searchByIsbn('9780441172719')).toBeNull();

      process.env.HARDCOVER_API_KEY = 'Bearer hc-secret-token';
      expect(provider.isAvailable()).toBe(true);

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        mockJsonResponse({
          data: {
            editions: [
              {
                isbn_13: '9780441172719',
                image: {url: 'https://assets.hardcover.app/dune.jpg'},
                book: {
                  title: 'Dune',
                  description: '<p>Arrakis desert saga.</p>',
                  release_date: '1965-08-01',
                  contributions: [{author: {name: 'Frank Herbert'}}],
                  featured_book_series: {
                    position: 1,
                    series: {name: 'Dune Chronicles'},
                  },
                },
              },
            ],
          },
        }),
      );

      const hit = await provider.searchByIsbn('9780441172719');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = fetchSpy.mock.calls[0];
      expect(calledUrl).toBe('https://api.hardcover.app/v1/graphql');
      expect(calledInit?.method).toBe('POST');
      expect(
        (calledInit?.headers as Record<string, string> | undefined)
          ?.Authorization,
      ).toBe('Bearer hc-secret-token');
      expect(hit).toMatchObject({
        title: 'Dune',
        author: 'Frank Herbert',
        series: 'Dune Chronicles #1',
        coverUrl: 'https://assets.hardcover.app/dune.jpg',
      });
    });
  });

  describe('PenguinRandomHouseProvider', () => {
    it('builds ISBN-13 CDN cover URLs without an API key and queries PRH API when PRH_API_KEY is set', async () => {
      delete process.env.PRH_API_KEY;
      const provider = new PenguinRandomHouseProvider();
      expect(
        PenguinRandomHouseProvider.buildPrhCoverCdnUrl('978-0-385-53785-8'),
      ).toBe('https://images.randomhouse.com/cover/9780385537858');
      expect(PenguinRandomHouseProvider.buildPrhCoverCdnUrl('0385537859')).toBe(
        '',
      );

      const covers = await provider.resolveCovers({isbn: '9780385537858'});
      expect(covers).toHaveLength(1);
      expect(covers[0].url).toBe(
        'https://images.randomhouse.com/cover/9780385537858',
      );

      process.env.PRH_API_KEY = 'prh-test-key';
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        mockJsonResponse({
          data: {
            titles: [
              {
                isbn: '9780385537858',
                titleweb: 'Inferno',
                authorweb: 'Dan Brown',
                onsaledate: '2013-05-14',
                seriesname: 'Robert Langdon',
                flapcopy: '<p>Dante thriller in Florence.</p>',
                subjectcategorydescription1: 'Thriller',
              },
            ],
          },
        }),
      );

      const hit = await provider.searchByIsbn('9780385537858');
      expect(hit).toMatchObject({
        title: 'Inferno',
        author: 'Dan Brown',
        series: 'Robert Langdon',
        synopsis: 'Dante thriller in Florence.',
      });
    });
  });

  describe('LibraryOfCongressProvider', () => {
    it('normalizes "Last, First, 1920-1986" contributor formatting and trailing title punctuation', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        mockJsonResponse({
          results: [
            {
              title: 'Dune /',
              contributor: ['Herbert, Frank, 1920-1986'],
              date: '1965-08-01',
              subject: ['Science Fiction'],
              description: ['Classic ecology novel.'],
            },
          ],
        }),
      );

      const provider = new LibraryOfCongressProvider();
      const hit = await provider.searchByIsbn('9780441172719');
      expect(hit).toMatchObject({
        title: 'Dune',
        author: 'Frank Herbert',
        publishedDate: '1965-08-01',
        synopsis: 'Classic ecology novel.',
      });
    });
  });

  describe('InventaireWikidataProvider', () => {
    it('resolves entity labels, relative image URLs, and series ordinal claims', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        mockJsonResponse({
          entities: {
            'isbn:9780441172719': {
              labels: {en: 'Dune'},
              descriptions: {en: '1965 science fiction novel by Frank Herbert'},
              image: {url: '/img/entities/dune.jpg'},
              claims: {
                'wdt:P577': ['1965-08-01T00:00:00Z'],
                'wdt:P1545': ['1'],
              },
            },
          },
        }),
      );

      const provider = new InventaireWikidataProvider();
      const hit = await provider.searchByIsbn('9780441172719');
      expect(hit).toMatchObject({
        title: 'Dune',
        coverUrl: 'https://inventaire.io/img/entities/dune.jpg',
        publishedDate: '1965-08-01',
        series: 'Book #1',
      });
    });
  });

  describe('LongitoodCoverProvider', () => {
    it('requires ISBN-13 for ISBN lookup and upgrades cover URL to https', async () => {
      const provider = new LongitoodCoverProvider();
      expect(await provider.searchByIsbn('0441172717')).toBeNull();

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        mockJsonResponse({url: 'http://images.gr-assets.com/books/dune.jpg'}),
      );

      const covers = await provider.resolveCovers({
        isbn: '9780441172719',
        title: 'Dune',
        author: 'Frank Herbert',
      });
      expect(covers).toHaveLength(1);
      expect(covers[0].url).toBe('https://images.gr-assets.com/books/dune.jpg');
    });
  });

  describe('WikipediaProvider', () => {
    it('sanitizes composite/editorial author names and skips disambiguation pages', async () => {
      expect(sanitizeAuthorName('Unknown Author')).toEqual([]);
      expect(
        sanitizeAuthorName('Edited by Neil Gaiman & Terry Pratchett (Intro)'),
      ).toEqual(['Neil Gaiman & Terry Pratchett', 'Neil Gaiman']);

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          mockJsonResponse({
            query: {
              pages: {
                '101': {extract: 'Foo Bar may refer to: a town or a person.'},
              },
            },
          }),
        )
        .mockResolvedValueOnce(
          mockJsonResponse({
            query: {
              pages: {
                '202': {
                  extract:
                    'Susanna Clarke is an English author known for Piranesi.',
                },
              },
            },
          }),
        );

      const wiki = new WikipediaProvider();
      expect(await wiki.fetchAuthorBio('Foo Bar')).toBeNull();

      const bio1 = await wiki.fetchAuthorBio('Susanna Clarke');
      const bio2 = await wiki.fetchAuthorBio('Susanna Clarke'); // served from in-memory cache
      expect(bio1).toContain('Susanna Clarke is an English author');
      expect(bio2).toBe(bio1);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('catalogStitcher', () => {
    it('groups matching hits, prefers structured series and higher cover resolution tier, and verifies covers', async () => {
      expect(normalizeProviderHits(null)).toEqual([]);
      expect(
        scoreCoverCandidate(
          {url: 'u', source: 'Apple Books', resolutionTier: 'ultra'},
          new Map([['Apple Books', 95]]),
        ),
      ).toBe(395);

      const hitA: ProviderBookHit = {
        providerId: 'google-books',
        providerName: 'Google Books',
        title: 'Dune (Deluxe Edition)',
        author: 'Frank Herbert',
        isbn: '0441172717',
        coverUrl: 'https://books.google.com/dune.jpg',
        coverResolutionTier: 'high',
        synopsis:
          'Set on the desert planet Arrakis, Dune is the story of the boy Paul Atreides.',
        primaryGenre: 'Science Fiction',
        subgenres: ['Space Opera'],
      };
      const hitB: ProviderBookHit = {
        providerId: 'hardcover',
        providerName: 'Hardcover',
        title: 'Dune',
        author: 'Frank Herbert',
        isbn: '9780441172719',
        coverUrl: 'https://assets.hardcover.app/dune.jpg',
        coverResolutionTier: 'ultra',
        series: 'Dune Chronicles #1',
        publishedDate: '1965-08-01',
        subgenres: ['Ecological Sci-Fi'],
      };

      expect(canonicalBookGroupKey(hitA)).toBe(canonicalBookGroupKey(hitB));

      const providers = [
        {id: 'hardcover', authorityWeight: 90},
        {id: 'google-books', authorityWeight: 85},
      ] as unknown as CatalogSourceProvider[];

      const stitched = await stitchProviderBookHits(
        [hitA, hitB],
        {
          providers,
          coverAuthorityBySource: new Map([
            ['Hardcover', 90],
            ['Google Books', 85],
          ]),
          structuredSeriesProviderIds: new Set(['hardcover']),
          verifyCoverUrl: async url => !url.includes('books.google.com'),
        },
        {verifyCovers: true},
      );

      expect(stitched).toHaveLength(1);
      expect(stitched[0]).toMatchObject({
        title: 'Dune',
        author: 'Frank Herbert',
        isbn: '9780441172719',
        coverUrl: 'https://assets.hardcover.app/dune.jpg',
        series: 'Dune Chronicles #1',
        publishedDate: '1965-08-01',
        primaryGenre: 'Science Fiction',
      });
      expect(stitched[0].subgenres).toEqual(
        expect.arrayContaining(['Space Opera', 'Ecological Sci-Fi']),
      );
      expect(stitched[0].sources).toEqual(
        expect.arrayContaining(['Hardcover', 'Google Books']),
      );
    });

    it('rejects Google Books 9,103-byte placeholder cover PNGs in verifyCatalogCoverUrl', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({
          'content-length': String(GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH),
        }),
      } as unknown as Response);

      const cache = new Map<string, CatalogCacheEntry<boolean>>();
      const ok = await verifyCatalogCoverUrl(
        'https://books.google.com/books/content?id=missing',
        cache,
        60_000,
      );
      expect(ok).toBe(false);
      expect(
        cache.get('https://books.google.com/books/content?id=missing')?.value,
      ).toBe(false);
    });
  });
});
