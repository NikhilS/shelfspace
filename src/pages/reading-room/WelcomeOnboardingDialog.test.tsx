import {describe, it, expect, vi} from 'vitest';
import {render, screen, fireEvent} from '@testing-library/react';
import {WelcomeOnboardingDialog} from './WelcomeOnboardingDialog';

describe('WelcomeOnboardingDialog', () => {
  it('navigates across all 4 slides via Next/Back, step buttons, and keyboard arrows, and triggers launchpad actions', () => {
    const onDismiss = vi.fn();
    const onCreateLibrary = vi.fn();
    const onTrackBook = vi.fn();

    render(
      <WelcomeOnboardingDialog
        isOpen={true}
        readerName="Nikhil"
        isOnline={true}
        onDismiss={onDismiss}
        onCreateLibrary={onCreateLibrary}
        onTrackBook={onTrackBook}
      />,
    );

    expect(screen.getByTestId('welcome-onboarding-dialog')).toBeInTheDocument();
    expect(
      screen.getByText('Welcome to book(ish), Nikhil'),
    ).toBeInTheDocument();
    expect(screen.getByText('01 / 04')).toBeInTheDocument();

    // Advance to Slide 2 via Next button
    fireEvent.click(screen.getByTestId('welcome-next-btn'));
    expect(
      screen.getByText('Catalog an entire bookshelf in seconds'),
    ).toBeInTheDocument();
    expect(screen.getByText('02 / 04')).toBeInTheDocument();

    // Advance to Slide 3 via ArrowRight key
    fireEvent.keyDown(window, {key: 'ArrowRight'});
    expect(
      screen.getByText('Explore your books across space, time & theme'),
    ).toBeInTheDocument();
    expect(screen.getByText('03 / 04')).toBeInTheDocument();

    // Step back to Slide 2 via ArrowLeft key
    fireEvent.keyDown(window, {key: 'ArrowLeft'});
    expect(screen.getByText('02 / 04')).toBeInTheDocument();

    // Jump directly to Slide 4 via step indicator button
    fireEvent.click(
      screen.getByRole('button', {name: /Step 4 of 4: Ready to Begin/i}),
    );
    expect(
      screen.getByText('How would you like to start?'),
    ).toBeInTheDocument();
    expect(screen.getByText('04 / 04')).toBeInTheDocument();

    // Trigger launchpad actions
    fireEvent.click(screen.getByTestId('welcome-action-create-library'));
    expect(onCreateLibrary).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('welcome-action-track-book'));
    expect(onTrackBook).toHaveBeenCalledWith('reading');

    fireEvent.click(screen.getByTestId('welcome-action-explore'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('supports immediate Skip dismissal from early slides', () => {
    const onDismiss = vi.fn();
    render(
      <WelcomeOnboardingDialog
        isOpen={true}
        onDismiss={onDismiss}
        onCreateLibrary={vi.fn()}
        onTrackBook={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('welcome-skip-btn'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('shows optional claim username trigger on final launchpad when unclaimed and displays handle badge when claimed', () => {
    const {rerender} = render(
      <WelcomeOnboardingDialog
        isOpen={true}
        isOnline={true}
        claimedUsername={null}
        onDismiss={vi.fn()}
        onCreateLibrary={vi.fn()}
        onTrackBook={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', {name: /Step 4 of 4: Ready to Begin/i}),
    );
    expect(
      screen.getByTestId('welcome-claim-username-trigger'),
    ).toBeInTheDocument();

    rerender(
      <WelcomeOnboardingDialog
        isOpen={true}
        isOnline={true}
        claimedUsername="josé"
        onDismiss={vi.fn()}
        onCreateLibrary={vi.fn()}
        onTrackBook={vi.fn()}
      />,
    );
    expect(
      screen.getByTestId('welcome-claimed-username-badge'),
    ).toHaveTextContent('bookish.ai.studio/@josé');
  });
});
