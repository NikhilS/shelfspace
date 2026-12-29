import {describe, it, expect, vi} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {BulkActionsBar} from './BulkActionsBar';

describe('BulkActionsBar', () => {
  it('supports clearing selection and 2-step bulk delete confirmation', () => {
    const onClear = vi.fn();
    const onStatusChange = vi.fn();
    const onDeleteSelected = vi.fn();

    render(
      <BulkActionsBar
        selectedCount={3}
        onClear={onClear}
        onStatusChange={onStatusChange}
        onDeleteSelected={onDeleteSelected}
      />,
    );

    expect(screen.getByTestId('bulk-actions-bar')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();

    // Open 2-step delete confirmation and cancel first
    fireEvent.click(screen.getByTestId('bulk-delete-trigger'));
    expect(screen.getByText('Delete 3 books?')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('bulk-delete-cancel'));
    expect(onDeleteSelected).not.toHaveBeenCalled();

    // Open again and confirm deletion
    fireEvent.click(screen.getByTestId('bulk-delete-trigger'));
    fireEvent.click(screen.getByTestId('bulk-delete-confirm'));
    expect(onDeleteSelected).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', {name: 'Clear selection'}));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
