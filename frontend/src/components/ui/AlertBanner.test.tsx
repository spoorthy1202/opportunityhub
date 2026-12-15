import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AlertBanner } from './AlertBanner';

describe('AlertBanner', () => {
  it('uses alert role for errors and supports dismissal', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();

    render(<AlertBanner kind="error" message="Invalid credentials" onDismiss={onDismiss} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid credentials');

    await user.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('uses status role for success banners', () => {
    render(<AlertBanner kind="success" message="Profile updated" />);
    expect(screen.getByRole('status')).toHaveTextContent('Profile updated');
  });
});
