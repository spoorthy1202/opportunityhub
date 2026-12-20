import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudentCgpaRequestModal } from './StudentCgpaRequestModal';

const submitCgpaRequestMock = vi.fn();
const uploadCgpaSupportingDocMock = vi.fn();

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    submitCgpaRequest: (...args: unknown[]) => submitCgpaRequestMock(...args),
    uploadCgpaSupportingDoc: (...args: unknown[]) => uploadCgpaSupportingDocMock(...args),
  };
});

describe('StudentCgpaRequestModal', () => {
  beforeEach(() => {
    submitCgpaRequestMock.mockReset();
    uploadCgpaSupportingDocMock.mockReset();
  });

  it('rejects identical CGPA, >2 decimal precision, and short reasons before calling API', async () => {
    const user = userEvent.setup();
    render(
      <StudentCgpaRequestModal
        open={true}
        currentVerifiedCgpa={7.82}
        onClose={vi.fn()}
        onSubmitted={vi.fn()}
      />
    );

    await user.type(screen.getByLabelText('Requested New CGPA'), '7.82');
    await user.type(screen.getByLabelText('Reason for change'), 'hey');
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    expect(
      screen.getByText('Requested CGPA must differ from your current verified CGPA.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Provide a reason of at least 5 characters explaining the CGPA change.')
    ).toBeInTheDocument();
    expect(submitCgpaRequestMock).not.toHaveBeenCalled();

    const cgpaInput = screen.getByLabelText(/^Requested New CGPA/);
    await user.clear(cgpaInput);
    await user.type(cgpaInput, '8.345');
    await user.click(screen.getByRole('button', { name: 'Submit request' }));
    expect(screen.getByText('CGPA may have at most 2 decimal places.')).toBeInTheDocument();
    expect(submitCgpaRequestMock).not.toHaveBeenCalled();
  });

  it('submits valid CGPA request with optional supporting PDF', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSubmitted = vi.fn();
    uploadCgpaSupportingDocMock.mockResolvedValueOnce('staging/cgpa-docs/stu-1/doc.pdf');
    submitCgpaRequestMock.mockResolvedValueOnce({ id: 'req-99', status: 'pending' });

    render(
      <StudentCgpaRequestModal
        open={true}
        currentVerifiedCgpa={7.82}
        onClose={onClose}
        onSubmitted={onSubmitted}
      />
    );

    await user.type(screen.getByLabelText('Requested New CGPA'), '8.34');
    await user.type(
      screen.getByLabelText('Reason for change'),
      'Semester 6 revaluation results published'
    );
    const pdfFile = new File(['%PDF-1.4\n%test'], 'transcript.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText('Supporting academic document PDF'), pdfFile);
    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    await waitFor(() => {
      expect(uploadCgpaSupportingDocMock).toHaveBeenCalledWith(pdfFile);
      expect(submitCgpaRequestMock).toHaveBeenCalledWith({
        requestedCgpa: 8.34,
        reason: 'Semester 6 revaluation results published',
        documentKey: 'staging/cgpa-docs/stu-1/doc.pdf',
      });
      expect(onSubmitted).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  });
});
