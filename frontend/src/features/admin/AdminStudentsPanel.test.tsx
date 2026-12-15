import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminStudentsPanel } from './AdminStudentsPanel';
import { ApiError, listAdminStudents } from '@/lib/api';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    listAdminStudents: vi.fn(),
  };
});

const mockedList = vi.mocked(listAdminStudents);

describe('AdminStudentsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it('lists students, forwards branch/search filters, and invokes Add to role with the selected student', async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();

    mockedList.mockResolvedValue({
      data: [
        {
          id: 'stu-1',
          name: 'Asha Student',
          email: 'asha@oh.dev',
          branch: 'CSE',
          cgpa: 8.6,
          backlogs: 0,
        },
      ],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });

    render(<AdminStudentsPanel refreshSignal={0} onAddStudentToRole={onAdd} />);

    expect(await screen.findByText('Asha Student')).toBeInTheDocument();
    expect(screen.getByText('8.60')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add to role' }));
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 'stu-1', email: 'asha@oh.dev' }));

    await user.type(screen.getByLabelText('Branch'), 'ISE');
    await waitFor(
      () =>
        expect(mockedList).toHaveBeenLastCalledWith(
          expect.objectContaining({ branch: 'ISE', page: 1, limit: 20 }),
          expect.any(AbortSignal)
        ),
      { timeout: 1500 }
    );
  });

  it('surfaces API errors cleanly', async () => {
    mockedList.mockRejectedValueOnce(new ApiError(500, 'Students service unavailable'));
    render(<AdminStudentsPanel refreshSignal={0} onAddStudentToRole={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Students service unavailable');
  });
});
