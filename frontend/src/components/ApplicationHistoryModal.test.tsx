import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplicationHistoryModal } from './ApplicationHistoryModal';
import { ApiError } from '@/lib/api';

const getHistoryMock = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    getApplicationHistory: (...args: unknown[]) => getHistoryMock(...args),
  };
});

describe('ApplicationHistoryModal', () => {
  beforeEach(() => {
    getHistoryMock.mockReset();
  });

  it('renders chronological events including admin override metadata', async () => {
    getHistoryMock.mockResolvedValueOnce([
      {
        from: null,
        to: 'applied',
        isOverride: false,
        note: 'Student applied',
        at: '2026-12-10T10:00:00.000Z',
        actorName: 'Asha Rao',
        actorRole: 'student',
      },
      {
        from: 'applied',
        to: 'shortlisted',
        isOverride: true,
        note: 'Committee approval',
        at: '2026-12-11T10:00:00.000Z',
        actorName: 'Placement Admin',
        actorRole: 'admin',
      },
    ]);

    render(
      <ApplicationHistoryModal
        applicationId="app-1"
        subtitle="Software Engineer at Acme Technologies"
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByText('Student applied')).toBeInTheDocument();
    expect(screen.getByText('Committee approval')).toBeInTheDocument();
    expect(screen.getByText('Admin override')).toBeInTheDocument();
    expect(screen.getByText('Software Engineer at Acme Technologies')).toBeInTheDocument();
  });

  it('displays API error banner and retries cleanly on click', async () => {
    const user = userEvent.setup();
    getHistoryMock.mockRejectedValueOnce(new ApiError(500, 'History service unavailable'));
    getHistoryMock.mockResolvedValueOnce([]);

    render(<ApplicationHistoryModal applicationId="app-2" onClose={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('History service unavailable');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No status events recorded')).toBeInTheDocument();
  });
});
