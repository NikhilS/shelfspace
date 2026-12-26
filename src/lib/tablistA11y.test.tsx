import fs from 'node:fs';
import path from 'node:path';
import {useState} from 'react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {
  getTabAriaProps,
  getTabId,
  getTabPanelAriaProps,
  getTabPanelId,
  handleTablistKeyDown,
} from './tablistA11y';
import {HeroShowcaseCard} from '../pages/marketing/HeroShowcaseCard';
import {ApiSchemaAndExamplesSection} from '../pages/developers/ApiSchemaAndExamplesSection';
import {
  PRESETS,
  TIMELINE_PRESET_PANEL_ID,
  TIMELINE_PRESET_TAB_PREFIX,
  TimelinePresetControls,
} from '../pages/timeline/TimelineControls';
import {SuggestedNextReadsCard} from '../components/book/SuggestedNextReadsCard';
import {ReadingListsDialog} from '../pages/dashboard/ReadingListsDialog';
import {ApiGettingStartedView} from '../pages/ApiGettingStartedView';
import {ReadStackCanvasCard} from '../pages/dashboard/ReadStackCanvasCard';
import {ConstellationChart} from '../pages/constellations/ConstellationChart';
import {Login} from '../pages/Login';
import {OauthAuthorizeView} from '../pages/OauthAuthorizeView';
import {WaitlistScreen} from '../components/account/WaitlistScreen';
import {AppLayout} from '../components/layout/AppLayout';
import type {
  BookRecommendationItem,
  RecommendationCategoryFilter,
} from '../schemas/recommendation';
import type {TrackedBookItem} from '../types';
import type {ScatterPoint} from '../hooks/useConstellationData';

let mockAuthState: {
  user: {uid: string; email: string; displayName: string} | null;
  isAuthReady: boolean;
  signIn: ReturnType<typeof vi.fn>;
  logOut: ReturnType<typeof vi.fn>;
} = {
  user: null,
  isAuthReady: true,
  signIn: vi.fn(),
  logOut: vi.fn(),
};

vi.mock('../stores/authStore', () => ({
  useAuth: () => mockAuthState,
}));

vi.mock('../hooks/useAppPermissions', () => ({
  useAppPermissions: () => ({
    isAdmin: false,
    isAppAllowed: true,
    isLoadingPermissions: false,
    hasAiPlan: false,
  }),
}));

vi.mock('../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    auth: {
      getWaitlistStatus: {
        useQuery: () => ({data: null, isLoading: false, refetch: vi.fn()}),
      },
      joinWaitlist: {
        useMutation: () => ({mutateAsync: vi.fn(), isPending: false}),
      },
    },
    oauth: {
      getAuthorizeContext: {
        useQuery: () => ({data: undefined, error: null, isLoading: false}),
      },
      approveAuthorization: {
        useMutation: () => ({mutateAsync: vi.fn(), isPending: false}),
      },
    },
  },
}));

vi.mock('../components/account/UserProfileDialog', () => ({
  UserProfileDialog: () => null,
}));

function walkSourceFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, {withFileTypes: true});
  const results: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(fullPath));
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

function assertTablistWiring(tablist: HTMLElement): HTMLElement[] {
  const tabs = Array.from(
    tablist.querySelectorAll<HTMLElement>('[role="tab"]'),
  );
  expect(tabs.length).toBeGreaterThanOrEqual(2);

  const selectedTabs = tabs.filter(
    tab => tab.getAttribute('aria-selected') === 'true',
  );
  expect(selectedTabs).toHaveLength(1);

  for (const tab of tabs) {
    const isSelected = tab.getAttribute('aria-selected') === 'true';
    expect(tab.id).toBeTruthy();
    expect(tab.getAttribute('tabindex')).toBe(isSelected ? '0' : '-1');
    const controlsId = tab.getAttribute('aria-controls');
    expect(controlsId).toBeTruthy();
    const panel = controlsId ? document.getElementById(controlsId) : null;
    expect(panel).not.toBeNull();
    expect(panel?.getAttribute('role')).toBe('tabpanel');
  }

  const activeTab = selectedTabs[0];
  const activePanelId = activeTab.getAttribute('aria-controls');
  const activePanel = activePanelId
    ? document.getElementById(activePanelId)
    : null;
  expect(activePanel?.getAttribute('aria-labelledby')).toBe(activeTab.id);

  return tabs;
}

describe('tablistA11y helper unit contracts', () => {
  it('builds deterministic matching tab and tabpanel ARIA attributes', () => {
    expect(getTabId('shelf-care', 'enrichment')).toBe(
      'shelf-care-tab-enrichment',
    );
    expect(getTabPanelId('shelf-care')).toBe('shelf-care-panel');

    const activeTab = getTabAriaProps('shelf-care', 'enrichment', true);
    const inactiveTab = getTabAriaProps('shelf-care', 'duplicates', false);
    const panel = getTabPanelAriaProps('shelf-care', 'enrichment');

    expect(activeTab).toEqual({
      role: 'tab',
      id: 'shelf-care-tab-enrichment',
      'aria-selected': true,
      'aria-controls': 'shelf-care-panel',
      tabIndex: 0,
    });
    expect(inactiveTab.tabIndex).toBe(-1);
    expect(inactiveTab['aria-selected']).toBe(false);
    expect(inactiveTab['aria-controls']).toBe('shelf-care-panel');
    expect(panel).toEqual({
      role: 'tabpanel',
      id: 'shelf-care-panel',
      'aria-labelledby': 'shelf-care-tab-enrichment',
    });
  });

  it('navigates ArrowRight, ArrowLeft, Home, End with wrap-around and skips disabled tabs', () => {
    const values = ['first', 'disabled', 'third'] as const;
    type SampleTab = (typeof values)[number];

    function Harness() {
      const [active, setActive] = useState<SampleTab>('first');
      return (
        <div>
          <div role="tablist" aria-label="Sample tabs">
            {values.map(val => (
              <button
                key={val}
                type="button"
                disabled={val === 'disabled'}
                {...getTabAriaProps('sample', val, active === val)}
                onClick={() => setActive(val)}
                onKeyDown={e =>
                  handleTablistKeyDown(e, values, active, setActive, {
                    prefix: 'sample',
                  })
                }
              >
                {val}
              </button>
            ))}
          </div>
          <div {...getTabPanelAriaProps('sample', active)}>Panel: {active}</div>
        </div>
      );
    }

    render(<Harness />);
    const firstBtn = screen.getByRole('tab', {name: 'first'});
    const thirdBtn = screen.getByRole('tab', {name: 'third'});

    firstBtn.focus();
    fireEvent.keyDown(firstBtn, {key: 'ArrowRight'});
    expect(thirdBtn).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(thirdBtn);

    fireEvent.keyDown(thirdBtn, {key: 'ArrowRight'});
    expect(firstBtn).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(firstBtn);

    fireEvent.keyDown(firstBtn, {key: 'End'});
    expect(thirdBtn).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(thirdBtn);

    fireEvent.keyDown(thirdBtn, {key: 'Home'});
    expect(firstBtn).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(firstBtn);

    fireEvent.keyDown(firstBtn, {key: 'ArrowLeft'});
    expect(thirdBtn).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(thirdBtn);
  });
});

describe('Static WAI-ARIA audit across all tablist widgets, SegmentedControl, and landmarks', () => {
  it('verifies every role="tablist" and tablist-mode SegmentedControl in src/ wires getTabAriaProps, handleTablistKeyDown, and tabpanel linkage', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const files = walkSourceFiles(srcRoot);
    let rawTablists = 0;
    let segmentedTablists = 0;
    const filesWithTablists: string[] = [];

    for (const filePath of files) {
      if (filePath.endsWith(`${path.sep}tablistA11y.ts`)) {
        continue;
      }
      const source = fs.readFileSync(filePath, 'utf8');
      const relPath = path.relative(process.cwd(), filePath);

      if (filePath.endsWith(`${path.sep}segmented-control.tsx`)) {
        expect(source).toContain('getTabAriaProps');
        expect(source).toContain('handleTablistKeyDown');
        continue;
      }

      const rawMatches = source.match(/role="tablist"/g) ?? [];
      const segmentedMatches = Array.from(
        source.matchAll(/<SegmentedControl\b(?:<[^>\n]+>)?\s*([\s\S]*?)\/>/g),
      ).filter(match => !match[1].includes('role="radiogroup"'));

      if (rawMatches.length === 0 && segmentedMatches.length === 0) {
        continue;
      }

      rawTablists += rawMatches.length;
      segmentedTablists += segmentedMatches.length;
      filesWithTablists.push(relPath);

      if (rawMatches.length > 0) {
        expect(source, `${relPath} must use getTabAriaProps`).toContain(
          'getTabAriaProps',
        );
        expect(source, `${relPath} must wire handleTablistKeyDown`).toContain(
          'handleTablistKeyDown',
        );
      }

      for (const segMatch of segmentedMatches) {
        expect(
          segMatch[1],
          `${relPath} tablist SegmentedControl must pass tabPrefix`,
        ).toContain('tabPrefix=');
      }

      const hasLocalPanelOrSharedPanel =
        source.includes('getTabPanelAriaProps') ||
        source.includes('TIMELINE_PRESET_PANEL_ID');
      expect(
        hasLocalPanelOrSharedPanel,
        `${relPath} must wire a matching role="tabpanel"`,
      ).toBe(true);
    }

    // 1 custom pill-strip tablist (SuggestedNextReadsCard) + 15 SegmentedControl tablists = 16 total
    expect(rawTablists).toBe(1);
    expect(segmentedTablists).toBe(15);
    expect(rawTablists + segmentedTablists).toBe(16);
    expect(filesWithTablists).toHaveLength(14);
  });

  it('ensures LibraryCollection does not render a duplicate nested <main> landmark', () => {
    const collectionPath = path.resolve(
      process.cwd(),
      'src/pages/library/LibraryCollection.tsx',
    );
    const source = fs.readFileSync(collectionPath, 'utf8');
    expect(source).not.toMatch(/<main[\s>]/);
  });
});

describe('Live component WAI-ARIA tablist keyboard & tabpanel contracts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState = {
      user: null,
      isAuthReady: true,
      signIn: vi.fn(),
      logOut: vi.fn(),
    };
  });

  it('wires HeroShowcaseCard with valid ARIA panel linkage and ArrowRight/Home/End navigation', () => {
    render(<HeroShowcaseCard />);
    const tablist = screen.getByRole('tablist', {name: 'Preview mode'});
    const [readingTab, shelfTab] = assertTablistWiring(tablist);

    readingTab.focus();
    fireEvent.keyDown(readingTab, {key: 'ArrowRight'});
    expect(shelfTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(shelfTab);
    assertTablistWiring(tablist);

    fireEvent.keyDown(shelfTab, {key: 'Home'});
    expect(readingTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(readingTab);
  });

  it('wires ApiSchemaAndExamplesSection worker language tabs with ArrowRight/End/Home navigation', () => {
    render(
      <ApiSchemaAndExamplesSection
        origin="https://bookish.example.com"
        copiedKey={null}
        onCopy={vi.fn()}
      />,
    );
    const tablist = screen.getByRole('tablist', {name: 'Worker code language'});
    const [tsTab, pyTab, curlTab] = assertTablistWiring(tablist);

    tsTab.focus();
    fireEvent.keyDown(tsTab, {key: 'ArrowRight'});
    expect(pyTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(pyTab);
    assertTablistWiring(tablist);

    fireEvent.keyDown(pyTab, {key: 'End'});
    expect(curlTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(curlTab);
    assertTablistWiring(tablist);

    fireEvent.keyDown(curlTab, {key: 'Home'});
    expect(tsTab).toHaveAttribute('aria-selected', 'true');
  });

  it('wires TimelinePresetControls era tabs to TIMELINE_PRESET_PANEL_ID with roving keys', () => {
    function TimelineHarness() {
      const [preset, setPreset] = useState('all');
      return (
        <div>
          <TimelinePresetControls
            selectedPreset={preset}
            zoomLevel={1}
            onPresetSelect={setPreset}
            onZoomChange={vi.fn()}
          />
          <div
            {...getTabPanelAriaProps(
              TIMELINE_PRESET_TAB_PREFIX,
              preset,
              TIMELINE_PRESET_PANEL_ID,
            )}
          >
            {preset}
          </div>
        </div>
      );
    }

    render(<TimelineHarness />);
    const tablist = screen.getByRole('tablist', {name: 'Timeline era focus'});
    const tabs = assertTablistWiring(tablist);
    expect(tabs).toHaveLength(PRESETS.length);

    tabs[0].focus();
    fireEvent.keyDown(tabs[0], {key: 'ArrowRight'});
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    assertTablistWiring(tablist);

    fireEvent.keyDown(tabs[1], {key: 'End'});
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    assertTablistWiring(tablist);
  });

  it('wires both SuggestedNextReadsCard tablists (filter bar + recommendation pill strip)', () => {
    const recommendations: BookRecommendationItem[] = [
      {
        id: 'rec-1',
        title: 'The Left Hand of Darkness',
        author: 'Ursula K. Le Guin',
        primaryGenre: 'Science Fiction',
        source: 'shelf',
        reason: 'Matches your taste.',
        matchTag: 'From Your Shelves',
        libraryId: 'lib-1',
        libraryName: 'Home',
        bookId: 'book-1',
        readingStatus: 'unset',
      },
      {
        id: 'rec-2',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        primaryGenre: 'Fantasy',
        source: 'ai_curator',
        reason: 'Labyrinthine archival atmosphere.',
        matchTag: 'Curated Pick',
      },
    ];

    function SuggestionsHarness() {
      const [filter, setFilter] = useState<RecommendationCategoryFilter>('all');
      return (
        <MemoryRouter>
          <SuggestedNextReadsCard
            recommendations={recommendations}
            activeFilter={filter}
            onFilterChange={setFilter}
            onRefresh={vi.fn()}
          />
        </MemoryRouter>
      );
    }

    render(<SuggestionsHarness />);
    const filterTablist = screen.getByRole('tablist', {
      name: 'Filter book suggestions',
    });
    const filterTabs = assertTablistWiring(filterTablist);
    filterTabs[0].focus();
    fireEvent.keyDown(filterTabs[0], {key: 'ArrowRight'});
    expect(filterTabs[1]).toHaveAttribute('aria-selected', 'true');
    assertTablistWiring(filterTablist);

    const recTablist = screen.getByRole('tablist', {
      name: 'Select book recommendation',
    });
    const recTabs = assertTablistWiring(recTablist);
    recTabs[0].focus();
    fireEvent.keyDown(recTabs[0], {key: 'ArrowRight'});
    expect(recTabs[1]).toHaveAttribute('aria-selected', 'true');
    assertTablistWiring(recTablist);
  });

  it('wires ReadingListsDialog shelf tabs with roving keys and tabpanel', () => {
    render(
      <MemoryRouter>
        <ReadingListsDialog
          isOpen={true}
          onClose={vi.fn()}
          allItems={[]}
          counts={{
            all: 0,
            reading: 0,
            want_to_read: 0,
            finished: 0,
            abandoned: 0,
          }}
          onStatusChange={vi.fn().mockResolvedValue(undefined)}
          onOpenTrackBook={vi.fn()}
        />
      </MemoryRouter>,
    );

    const tablist = screen.getByRole('tablist', {name: 'Reading list shelves'});
    const tabs = assertTablistWiring(tablist);
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], {key: 'End'});
    expect(tabs[tabs.length - 1]).toHaveAttribute('aria-selected', 'true');
    assertTablistWiring(tablist);
  });

  it('wires ApiGettingStartedView skip-link, main landmark, and both public API tablists', () => {
    render(
      <MemoryRouter>
        <ApiGettingStartedView />
      </MemoryRouter>,
    );

    const skipLink = screen.getByRole('link', {name: 'Skip to main content'});
    expect(skipLink).toHaveAttribute('href', '#main-content');
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main-content');
    expect(main).toHaveAttribute('tabindex', '-1');

    const oauthTablist = screen.getByRole('tablist', {
      name: 'OAuth 2.0 grant flow',
    });
    const [ccTab, pkceTab] = assertTablistWiring(oauthTablist);
    ccTab.focus();
    fireEvent.keyDown(ccTab, {key: 'ArrowRight'});
    expect(pkceTab).toHaveAttribute('aria-selected', 'true');
    assertTablistWiring(oauthTablist);
  });
});

describe('Interactive <canvas> keyboard accessibility & page landmarks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState = {
      user: {uid: 'u1', email: 'reader@example.com', displayName: 'Reader'},
      isAuthReady: true,
      signIn: vi.fn(),
      logOut: vi.fn(),
    };
  });

  it('supports keyboard cycling, live status updates, and semantic button footer in ReadStackCanvasCard', () => {
    const finishedBooks: TrackedBookItem[] = [
      {
        id: 'b-1',
        libraryId: 'lib-1',
        libraryName: 'Sterling Place',
        isVirtual: false,
        ownershipStatus: 'owned',
        readingStatus: 'finished',
        title: 'Invisible Cities',
        author: 'Italo Calvino',
        addedAt: '2026-01-02',
      },
      {
        id: 'b-2',
        libraryId: 'lib-1',
        libraryName: 'Sterling Place',
        isVirtual: false,
        ownershipStatus: 'owned',
        readingStatus: 'finished',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        addedAt: '2026-01-01',
      },
    ];

    render(
      <MemoryRouter>
        <ReadStackCanvasCard
          finishedBooks={finishedBooks}
          onOpenAllRead={vi.fn()}
          onTrackBook={vi.fn()}
        />
      </MemoryRouter>,
    );

    const canvas = screen.getByRole('region', {
      name: /Interactive stack of your last 2 finished books/i,
    });
    expect(canvas.tagName).toBe('CANVAS');
    expect(canvas).toHaveAttribute('tabindex', '0');

    const liveStatus = screen.getByRole('status');
    expect(liveStatus).toHaveTextContent(/Book 1 of 2: Invisible Cities/i);

    fireEvent.keyDown(canvas, {key: 'ArrowRight'});
    expect(liveStatus).toHaveTextContent(/Book 2 of 2: Piranesi/i);

    fireEvent.keyDown(canvas, {key: 'Home'});
    expect(liveStatus).toHaveTextContent(/Book 1 of 2: Invisible Cities/i);

    // Modifier-key browser navigation shortcuts (Cmd/Alt + ArrowRight) must NOT be swallowed
    const cmdArrowEvent = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    canvas.dispatchEvent(cmdArrowEvent);
    expect(cmdArrowEvent.defaultPrevented).toBe(false);
    expect(liveStatus).toHaveTextContent(/Book 1 of 2: Invisible Cities/i);

    // Callout footer is a semantic button, never a clickable div
    const openFooterBtn = screen.getByRole('button', {
      name: /Invisible Cities/i,
    });
    expect(openFooterBtn.tagName).toBe('BUTTON');
  });

  it('supports keyboard focus, star cycling, and live status updates in ConstellationChart', () => {
    const plotData: ScatterPoint[] = [
      {
        id: 'star-1',
        x: 0.2,
        y: 0.3,
        clusterId: 0,
        neighbors: [],
        book: {
          id: 'star-1',
          title: 'Dune',
          author: 'Frank Herbert',
          primaryGenre: 'Science Fiction',
        },
      },
      {
        id: 'star-2',
        x: 0.8,
        y: 0.7,
        clusterId: 1,
        neighbors: [],
        book: {
          id: 'star-2',
          title: 'The Name of the Rose',
          author: 'Umberto Eco',
          primaryGenre: 'Historical Fiction',
        },
      },
    ];

    render(
      <MemoryRouter>
        <ConstellationChart
          plotData={plotData}
          clusterNames={{0: 'Desert Epics', 1: 'Monastic Mysteries'}}
          libraryId="lib-1"
        />
      </MemoryRouter>,
    );

    const canvas = screen.getByRole('region', {
      name: /Interactive literary constellation map with 2 books/i,
    });
    expect(canvas.tagName).toBe('CANVAS');
    expect(canvas).toHaveAttribute('tabindex', '0');
    expect(canvas).toHaveAttribute(
      'aria-describedby',
      'constellation-canvas-instructions',
    );

    fireEvent.keyDown(canvas, {key: 'ArrowRight'});
    expect(screen.getByRole('status')).toHaveTextContent(
      /Selected book: Dune by Frank Herbert, constellation Desert Epics/i,
    );

    fireEvent.keyDown(canvas, {key: 'End'});
    expect(screen.getByRole('status')).toHaveTextContent(
      /Selected book: The Name of the Rose by Umberto Eco, constellation Monastic Mysteries/i,
    );

    // Modifier-key browser zoom (Cmd/Ctrl + '+' / '-' / '0') and Back/Forward must NOT be intercepted
    for (const init of [
      {key: '+', metaKey: true},
      {key: '-', ctrlKey: true},
      {key: '0', metaKey: true},
      {key: 'ArrowLeft', altKey: true},
    ]) {
      const shortcutEvent = new KeyboardEvent('keydown', {
        ...init,
        bubbles: true,
        cancelable: true,
      });
      canvas.dispatchEvent(shortcutEvent);
      expect(shortcutEvent.defaultPrevented).toBe(false);
    }
    expect(screen.getByRole('status')).toHaveTextContent(
      /Selected book: The Name of the Rose by Umberto Eco, constellation Monastic Mysteries/i,
    );

    fireEvent.keyDown(canvas, {key: 'Escape'});
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('exposes skip-to-content link and #main-content landmark on AppLayout, Login (loading & loaded), OauthAuthorizeView, and WaitlistScreen', () => {
    // 1. AppLayout
    const appLayoutView = render(
      <MemoryRouter>
        <AppLayout>
          <div>Content</div>
        </AppLayout>
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('link', {name: 'Skip to main content'}),
    ).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    appLayoutView.unmount();

    // 2. Login loading state
    mockAuthState = {
      user: null,
      isAuthReady: false,
      signIn: vi.fn(),
      logOut: vi.fn(),
    };
    const loginLoadingView = render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    loginLoadingView.unmount();

    // 3. Login loaded state
    mockAuthState = {
      user: null,
      isAuthReady: true,
      signIn: vi.fn(),
      logOut: vi.fn(),
    };
    const loginView = render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('link', {name: 'Skip to main content'}),
    ).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    loginView.unmount();

    // 4. OauthAuthorizeView (invalid params branch + zero nested Link>Button)
    const oauthView = render(
      <MemoryRouter initialEntries={['/oauth/authorize']}>
        <OauthAuthorizeView />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('link', {name: 'Skip to main content'}),
    ).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    const returnLink = screen.getByRole('link', {
      name: 'Return to Reading Room',
    });
    expect(returnLink.querySelector('button')).toBeNull();
    oauthView.unmount();

    // 5. WaitlistScreen
    const waitlistView = render(
      <MemoryRouter>
        <WaitlistScreen
          user={{
            email: 'reader@example.com',
            displayName: 'Reader',
            photoURL: null,
          }}
          onRefetchPermissions={vi.fn()}
          onSignOut={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('link', {name: 'Skip to main content'}),
    ).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    waitlistView.unmount();
  });
});
