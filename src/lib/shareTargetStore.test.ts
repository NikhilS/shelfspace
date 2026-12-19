import {describe, it, expect} from 'vitest';
import {
  consumeStagedSharedPhoto,
  extractBookQueryFromSharedInput,
  peekStagedSharedPhoto,
  stageSharedPhotoForScanner,
} from './shareTargetStore';

describe('shareTargetStore', () => {
  it('extracts ISBN-13 and ISBN-10 codes from shared text and retail URLs', () => {
    expect(
      extractBookQueryFromSharedInput({
        text: 'Reading Piranesi right now! ISBN 978-1-63557-563-7',
      }),
    ).toBe('9781635575637');

    expect(
      extractBookQueryFromSharedInput({
        url: 'https://www.amazon.com/Left-Hand-Darkness-Ursula-Guin/dp/0441478123?ref=share',
      }),
    ).toBe('0441478123');
  });

  it('cleans shared titles and extracts readable slugs from Goodreads and Bookshop URLs', () => {
    expect(
      extractBookQueryFromSharedInput({
        title: 'The Dispossessed by Ursula K. Le Guin | Goodreads',
        url: 'https://www.goodreads.com/book/show/13651',
      }),
    ).toBe('The Dispossessed by Ursula K. Le Guin');

    expect(
      extractBookQueryFromSharedInput({
        url: 'https://www.goodreads.com/book/show/18423.The_Left_Hand_of_Darkness',
      }),
    ).toBe('The Left Hand of Darkness');

    expect(
      extractBookQueryFromSharedInput({
        url: 'https://bookshop.org/p/books/a-wizard-of-earthsea-ursula-k-le-guin/14281',
      }),
    ).toBe('a wizard of earthsea ursula k le guin');
  });

  it('stages and consumes shared bookshelf photos once', () => {
    stageSharedPhotoForScanner({
      dataUrl: 'data:image/jpeg;base64,abc',
      fileName: 'shelf.jpg',
      receivedAtMs: 12345,
    });
    expect(peekStagedSharedPhoto()?.fileName).toBe('shelf.jpg');
    expect(consumeStagedSharedPhoto()?.dataUrl).toBe(
      'data:image/jpeg;base64,abc',
    );
    expect(consumeStagedSharedPhoto()).toBeNull();
  });
});
