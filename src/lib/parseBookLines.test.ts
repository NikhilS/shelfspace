import {describe, expect, it} from 'vitest';
import {createExtractedRowId, parseBookLines} from './parseBookLines';

describe('parseBookLines', () => {
  it('parses bare ISBN-10 and ISBN-13 lines with hyphens or ISBN prefixes', () => {
    const parsed = parseBookLines(
      '978-0-14-044913-6\nISBN-10: 0140449132\n043906487X',
    );
    expect(parsed).toEqual([
      {isbn: '9780140449136'},
      {isbn: '0140449132'},
      {isbn: '043906487X'},
    ]);
  });

  it('parses em-dash, hyphen, pipe, "by", tab-separated, and plain title lines', () => {
    const parsed = parseBookLines(
      [
        'The Rings of Saturn — W.G. Sebald',
        'Piranesi - Susanna Clarke',
        'Dune | Frank Herbert',
        'Invisible Cities by Italo Calvino',
        'The Left Hand of Darkness\tUrsula K. Le Guin\t9780441478125',
        'epic of gilgamesh',
      ].join('\n'),
    );

    expect(parsed).toEqual([
      {title: 'The Rings of Saturn', author: 'W.G. Sebald'},
      {title: 'Piranesi', author: 'Susanna Clarke'},
      {title: 'Dune', author: 'Frank Herbert'},
      {title: 'Invisible Cities', author: 'Italo Calvino'},
      {
        title: 'The Left Hand of Darkness',
        author: 'Ursula K. Le Guin',
        isbn: '9780441478125',
      },
      {title: 'epic of gilgamesh'},
    ]);
  });

  it('generates collision-free row IDs for sequential items', () => {
    const id0 = createExtractedRowId(0);
    const id1 = createExtractedRowId(1);
    expect(id0).not.toBe(id1);
    expect(id0).toMatch(/^row_/);
  });
});
