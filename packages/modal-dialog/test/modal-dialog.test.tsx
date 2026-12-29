import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { ModalBackdrop, ModalDialog } from '../src/index.ts';

afterEach(cleanup);

describe('@qipao/modal-dialog', () => {
  test('renders accessible dialog semantics and backdrop slot', () => {
    const { container, getByRole } = render(
      <ModalBackdrop>
        <ModalDialog aria-label="导入笔记">内容</ModalDialog>
      </ModalBackdrop>,
    );
    expect(
      container.querySelector('[data-slot="modal-backdrop"]'),
    ).not.toBeNull();
    const dlg = getByRole('dialog', { name: '导入笔记' });
    expect(dlg.getAttribute('aria-modal')).toBe('true');
  });
});
