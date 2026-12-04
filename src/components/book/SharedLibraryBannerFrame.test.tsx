import React from 'react';
import {describe, it, expect, beforeEach} from 'vitest';
import {render, screen, act} from '@testing-library/react';
import {
  ArchivalParchmentBannerArt,
  SharedLibraryBannerFrame,
} from './SharedLibraryBannerFrame';
import {useCoverTransitionStore} from '../../stores/coverTransitionStore';

describe('SharedLibraryBannerFrame & ArchivalParchmentBannerArt', () => {
  beforeEach(() => {
    useCoverTransitionStore.getState().resetCoverTransitions();
  });

  it('keeps library card banners grounded in place with zero FLIP elevation clone during transitions', () => {
    render(
      <>
        <SharedLibraryBannerFrame
          libraryId="lib-active"
          data-testid="banner-active"
        >
          <span>Active Library Banner</span>
        </SharedLibraryBannerFrame>
        <SharedLibraryBannerFrame
          libraryId="lib-idle"
          data-testid="banner-idle"
        >
          <span>Idle Library Banner</span>
        </SharedLibraryBannerFrame>
      </>,
    );

    expect(screen.getByTestId('banner-active').style.zIndex).toBe('');
    expect(screen.getByTestId('banner-idle').style.zIndex).toBe('');

    act(() => {
      useCoverTransitionStore.getState().armLibraryTransition({
        libraryId: 'lib-active',
        originRouteKey: '/',
        scrollY: 120,
      });
    });

    // Grounded threshold dissolve never promotes the card banner into a stretching z-30 flying clone
    expect(screen.getByTestId('banner-active').style.zIndex).toBe('');
    expect(screen.getByTestId('banner-idle').style.zIndex).toBe('');
  });

  it('renders unified warm parchment banner artwork in both card and header variants', () => {
    render(
      <>
        <ArchivalParchmentBannerArt variant="card" collectionIndex={0} />
        <ArchivalParchmentBannerArt variant="header" />
      </>,
    );

    expect(
      screen.getByTestId('archival-parchment-banner-card'),
    ).toHaveTextContent('Archival Collection · Vol. 01');
    expect(
      screen.getByTestId('archival-parchment-banner-header'),
    ).toBeInTheDocument();
  });
});
