import {useState} from 'react';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {CollaboratorInviteCombobox} from './CollaboratorInviteCombobox';

const mockListKnownCollaborators = vi.fn<
  () => {
    data: {
      contacts: Array<{
        email: string;
        displayName?: string;
        photoURL?: string;
      }>;
    };
    isLoading: boolean;
  }
>();

vi.mock('../../lib/trpc', () => ({
  trpc: {
    library: {
      listKnownCollaborators: {
        useQuery: () => mockListKnownCollaborators(),
      },
    },
  },
}));

function ControlledCombobox() {
  const [value, setValue] = useState('');
  return (
    <CollaboratorInviteCombobox
      libraryId="lib-1"
      value={value}
      onChange={setValue}
    />
  );
}

describe('CollaboratorInviteCombobox', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListKnownCollaborators.mockReturnValue({
      data: {
        contacts: [
          {
            email: 'priya@example.com',
            displayName: 'Priya Sharma',
          },
          {
            email: 'alex@example.com',
            displayName: 'Alex Rivera',
          },
        ],
      },
      isLoading: false,
    });
  });

  it('shows known collaborators on focus, filters by query, and selects via keyboard', () => {
    render(<ControlledCombobox />);

    const input = screen.getByRole<HTMLInputElement>('combobox', {
      name: /collaborator email address/i,
    });
    fireEvent.focus(input);

    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.getByText('Priya Sharma')).toBeInTheDocument();
    expect(screen.getByText('Alex Rivera')).toBeInTheDocument();

    fireEvent.change(input, {target: {value: 'priya'}});
    expect(screen.getByText('Priya Sharma')).toBeInTheDocument();
    expect(screen.queryByText('Alex Rivera')).not.toBeInTheDocument();

    fireEvent.keyDown(input, {key: 'ArrowDown'});
    fireEvent.keyDown(input, {key: 'Enter'});

    expect(input.value).toBe('priya@example.com');
  });
});
