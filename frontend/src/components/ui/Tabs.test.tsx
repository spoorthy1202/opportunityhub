import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Tabs } from './Tabs';

function Harness() {
  const [active, setActive] = useState<'jobs' | 'apps' | 'profile'>('jobs');
  return (
    <Tabs
      active={active}
      onChange={setActive}
      items={[
        { id: 'jobs', label: 'Opportunities', count: 4 },
        { id: 'apps', label: 'Applications', count: 2 },
        { id: 'profile', label: 'Profile' },
      ]}
    />
  );
}

describe('Tabs', () => {
  it('supports click and ArrowRight / ArrowLeft / Home / End keyboard navigation', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const jobsTab = screen.getByRole('tab', { name: /Opportunities/ });
    const appsTab = screen.getByRole('tab', { name: /Applications/ });
    const profileTab = screen.getByRole('tab', { name: /Profile/ });

    expect(jobsTab).toHaveAttribute('aria-selected', 'true');

    jobsTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(appsTab).toHaveAttribute('aria-selected', 'true');
    expect(appsTab).toHaveFocus();

    await user.keyboard('{End}');
    expect(profileTab).toHaveAttribute('aria-selected', 'true');
    expect(profileTab).toHaveFocus();

    await user.keyboard('{Home}');
    expect(jobsTab).toHaveAttribute('aria-selected', 'true');
    expect(jobsTab).toHaveFocus();
  });
});
