import {describe, expect, it} from 'vitest';
import {
  buildShareableHandleUrl,
  formatHandleSegment,
  getBookDetailPath,
  getLibraryPath,
  getReadingAddPath,
  getReadingRoomPath,
  getReadingVisualizerPath,
  stripHandlePrefix,
} from './routes';

describe('routes helpers with Unicode handles', () => {
  it('formats and strips ASCII and Unicode handle prefixes safely', () => {
    expect(formatHandleSegment('Nikhil')).toBe('/@nikhil');
    expect(formatHandleSegment('josé')).toBe('/@jos%C3%A9');

    expect(stripHandlePrefix('/@nikhil')).toEqual({
      handle: 'nikhil',
      restPath: '/',
    });
    expect(stripHandlePrefix('/@jos%C3%A9/constellation')).toEqual({
      handle: 'josé',
      restPath: '/constellation',
    });
    expect(
      stripHandlePrefix(
        `/@${encodeURIComponent('निखिल')}/library/lib-1/book/b-1`,
      ),
    ).toEqual({
      handle: 'निखिल',
      restPath: '/library/lib-1/book/b-1',
    });
    expect(stripHandlePrefix('/library/lib-1')).toEqual({
      handle: null,
      restPath: '/library/lib-1',
    });
  });

  it('builds Reading Room, visualizer, library, and book paths with and without username', () => {
    expect(getReadingRoomPath(null)).toBe('/');
    expect(getReadingRoomPath('nikhil')).toBe('/@nikhil');

    expect(getReadingAddPath(null)).toBe('/reading/add');
    expect(getReadingAddPath('nikhil')).toBe('/@nikhil/add');

    expect(getReadingVisualizerPath('constellation', null)).toBe(
      '/reading/constellation',
    );
    expect(getReadingVisualizerPath('map', 'nikhil')).toBe('/@nikhil/map');

    // Owned vs shared library paths
    expect(getLibraryPath('lib-1', {username: 'nikhil', isOwned: true})).toBe(
      '/@nikhil/library/lib-1',
    );
    expect(getLibraryPath('lib-1', {username: 'nikhil', isOwned: false})).toBe(
      '/library/lib-1',
    );
    expect(getLibraryPath('virtual_u1', {username: 'nikhil'})).toBe('/@nikhil');

    // Book detail hides virtual_<uid> once username is claimed
    expect(getBookDetailPath('virtual_u1', 'b-9', {username: 'nikhil'})).toBe(
      '/@nikhil/book/b-9',
    );
    expect(getBookDetailPath('virtual_u1', 'b-9', {username: null})).toBe(
      '/library/virtual_u1/book/b-9',
    );
    expect(
      getBookDetailPath('lib-1', 'b-9', {username: 'nikhil', isOwned: true}),
    ).toBe('/@nikhil/library/lib-1/book/b-9');
    expect(
      getBookDetailPath('lib-1', 'b-9', {username: 'nikhil', isOwned: false}),
    ).toBe('/library/lib-1/book/b-9');

    expect(buildShareableHandleUrl('josé', 'https://bookish.ai.studio')).toBe(
      'https://bookish.ai.studio/@josé',
    );
  });
});
