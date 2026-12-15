import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Modal } from './Modal';

describe('Modal', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <Modal open={false} title="Override status" onClose={vi.fn()}>
        <p>Body</p>
      </Modal>
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders an accessible dialog, closes on Escape, and closes on Close button', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <Modal open title="Override status" onClose={onClose} footer={<button type="button">Save</button>}>
        <label>
          Reason
          <input name="reason" />
        </label>
      </Modal>
    );

    const dialog = screen.getByRole('dialog', { name: 'Override status' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByLabelText('Reason')).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
