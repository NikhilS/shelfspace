import {describe, it, expect} from 'vitest';
import {render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {ExplorePerspectivesStrip} from './ExplorePerspectivesStrip';
import type {Book} from '../../types';

const sampleBooks: Book[] = [
  {
    id: 'b1',
    title: 'Dune',
    author: 'Frank Herbert',
    primaryGenre: 'Science Fiction',
    publishedDate: '1965',
    addedAt: '2026-01-01',
    geoMetadata: {
      isNonEarth: false,
      countries: [
        {
          countryCode: 'EG',
          name: 'Egypt',
          macroRegion: 'Middle East & North Africa',
          coordinates: {lat: 26.8206, lng: 30.8025},
          sublocations: [
            {
              name: 'Cairo',
              coordinates: {lat: 30.04, lng: 31.23},
              adminLevel: 'city',
            },
          ],
        },
      ],
    },
  },
  {
    id: 'b2',
    title: 'SPQR',
    author: 'Mary Beard',
    primaryGenre: 'History',
    temporalMetadata: {
      startYear: -509,
      endYear: 212,
      eraName: 'Roman Republic',
    },
    addedAt: '2026-01-02',
  },
];

describe('ExplorePerspectivesStrip', () => {
  it('renders Timeline, World Map, and Constellation gallery cards for /reading and computes metrics', () => {
    render(
      <MemoryRouter>
        <ExplorePerspectivesStrip
          books={sampleBooks}
          basePath="/reading"
          heading="Explore Your Reading"
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Explore Your Reading')).toBeInTheDocument();
    expect(screen.getByText('Chronology')).toBeInTheDocument();
    expect(screen.getByText('Cartography')).toBeInTheDocument();
    expect(screen.getByText('Star Chart')).toBeInTheDocument();
    expect(screen.getByText('2 Charted')).toBeInTheDocument();
    expect(screen.getByText('1 Places')).toBeInTheDocument();
    expect(screen.getByText('2 Genres')).toBeInTheDocument();

    const timelineLink = screen.getByTestId('perspective-card-timeline');
    const mapLink = screen.getByTestId('perspective-card-worldMap');
    const constellationLink = screen.getByTestId(
      'perspective-card-constellation',
    );

    expect(timelineLink).toHaveAttribute('href', '/reading/timeline');
    expect(mapLink).toHaveAttribute('href', '/reading/map');
    expect(constellationLink).toHaveAttribute('href', '/reading/constellation');
    expect(screen.queryByText('Have You Read It?')).not.toBeInTheDocument();
    expect(screen.getByText('3 Perspectives')).toBeInTheDocument();
  });

  it('renders Have You Read It? as the 4th gallery card on library pages with ready-now unread count', () => {
    const recentIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const libraryBooks: Book[] = [
      ...sampleBooks,
      {
        id: 'b-recent',
        title: 'Checked Two Hours Ago',
        author: 'Author',
        addedAt: '2026-01-02',
        readStatusReviewedAt: recentIso,
      },
      {
        id: 'b3',
        title: 'Meditations',
        author: 'Marcus Aurelius',
        addedAt: '2026-01-03',
        readingStatus: 'finished',
      },
      {
        id: 'b4',
        title: 'Abandoned Novel',
        author: 'Someone',
        addedAt: '2026-01-04',
        readingStatus: 'abandoned',
      },
    ];

    render(
      <MemoryRouter>
        <ExplorePerspectivesStrip
          books={libraryBooks}
          basePath="/library/lib-42"
          currentUserId="u-1"
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('4 Perspectives')).toBeInTheDocument();
    expect(screen.getByText('Shelf Triage')).toBeInTheDocument();
    expect(screen.getByText('Have You Read It?')).toBeInTheDocument();
    expect(screen.getByText('2 Unread')).toBeInTheDocument();

    const swipeLink = screen.getByTestId('perspective-card-readSwipe');
    expect(swipeLink).toHaveAttribute('href', '/library/lib-42/swipe');
  });

  it('displays Checked Recently badge when all unread books were checked within the last 2 days', () => {
    const recentIso = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    const recentlyCheckedBooks: Book[] = [
      {
        id: 'b1',
        title: 'Dune',
        author: 'Frank Herbert',
        addedAt: '2026-01-01',
        readStatusReviewedAt: recentIso,
      },
    ];

    render(
      <MemoryRouter>
        <ExplorePerspectivesStrip
          books={recentlyCheckedBooks}
          basePath="/library/lib-42"
          currentUserId="u-1"
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Checked Recently')).toBeInTheDocument();
  });
});
