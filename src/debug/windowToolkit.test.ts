import {describe, it, expect, beforeEach, vi} from 'vitest';
import {installBookishWindowToolkit} from './windowToolkit';
import {useEntityCacheStore} from '../stores/entityCacheStore';
import {queryClient} from '../lib/queryClient';

describe('installBookishWindowToolkit console helper suite', () => {
  beforeEach(() => {
    delete window.__bookish;
    queryClient.clear();
    useEntityCacheStore.getState().clearAllEntities();
  });

  it('attaches window.__bookish, inspects normalized entities, and deletes cleanly on dispose', async () => {
    const dispose = installBookishWindowToolkit();
    expect(window.__bookish).toBeDefined();

    useEntityCacheStore.getState().hydrateLibraryBooks('lib_alpha', [
      {
        id: 'book_1',
        libraryId: 'lib_alpha',
        title: 'Invisible Cities',
        author: 'Italo Calvino',
        format: 'physical',
        addedAt: '2026-01-01T00:00:00.000Z',
        readingStatus: 'finished',
      },
    ]);

    const inspected = window.__bookish?.entity('lib_alpha', 'book_1') as {
      entityKey: string;
      entityBook: {title: string} | null;
    };
    expect(inspected.entityKey).toBe('lib_alpha:book_1');
    expect(inspected.entityBook?.title).toBe('Invisible Cities');

    const audit = (await window.__bookish?.auditCache()) as {status: string};
    expect(audit.status).toBe('healthy');

    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    window.__bookish?.help();
    expect(infoSpy).toHaveBeenCalled();
    infoSpy.mockRestore();

    dispose();
    expect(window.__bookish).toBeUndefined();
  });
});
