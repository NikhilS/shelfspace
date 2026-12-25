import {describe, expect, it, vi} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {SegmentedControl} from './segmented-control';
import {InlineNoticeBanner} from './inline-notice-banner';
import {SearchInput} from './search-input';
import {CompactBookRow} from './compact-book-row';

describe('Shared UI Primitives', () => {
  it('SegmentedControl supports WAI-ARIA tablist keyboard navigation and roving tabindex', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="View mode"
        tabPrefix="demo-mode"
        value="overview"
        onChange={onChange}
        options={[
          {value: 'overview', label: 'Overview'},
          {value: 'books', label: 'All Books'},
          {value: 'stats', label: 'Stats'},
        ]}
      />,
    );

    const overviewTab = screen.getByRole('tab', {name: 'Overview'});
    const booksTab = screen.getByRole('tab', {name: 'All Books'});
    expect(overviewTab).toHaveAttribute('aria-selected', 'true');
    expect(overviewTab).toHaveAttribute('tabindex', '0');
    expect(booksTab).toHaveAttribute('tabindex', '-1');

    fireEvent.keyDown(overviewTab, {key: 'ArrowRight'});
    expect(onChange).toHaveBeenCalledWith('books');

    fireEvent.keyDown(overviewTab, {key: 'End'});
    expect(onChange).toHaveBeenCalledWith('stats');
  });

  it('InlineNoticeBanner renders status role for offline/warning and alert role for error', () => {
    const {rerender} = render(
      <InlineNoticeBanner variant="offline" testId="offline-banner">
        You&apos;re offline.
      </InlineNoticeBanner>,
    );
    expect(screen.getByRole('status')).toHaveTextContent("You're offline.");

    rerender(
      <InlineNoticeBanner variant="error" title="Error:">
        Could not save changes.
      </InlineNoticeBanner>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Error:Could not save changes.',
    );
  });

  it('SearchInput clears query via clear button and Escape key', () => {
    const onValueChange = vi.fn();
    render(
      <SearchInput
        value="Piranesi"
        onValueChange={onValueChange}
        placeholder="Search books"
      />,
    );

    const input = screen.getByPlaceholderText('Search books');
    fireEvent.keyDown(input, {key: 'Escape'});
    expect(onValueChange).toHaveBeenCalledWith('');

    onValueChange.mockClear();
    fireEvent.click(screen.getByLabelText('Clear search'));
    expect(onValueChange).toHaveBeenCalledWith('');
  });

  it('CompactBookRow renders semantic Link and falls back cleanly on cover image error', () => {
    render(
      <MemoryRouter>
        <CompactBookRow
          title="the left hand of darkness"
          author="ursula k. le guin"
          coverUrl="https://covers.example.com/broken.jpg"
          to="/library/lib-1/book/book-1"
        />
      </MemoryRouter>,
    );

    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', '/library/lib-1/book/book-1');
    expect(screen.getByText('The Left Hand of Darkness')).toBeInTheDocument();

    const img = screen.getByRole('img');
    fireEvent.error(img);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
});
