import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActionButton } from '../src/index.ts';

afterEach(cleanup);

describe('@qipao/action-button', () => {
  test('renders RSC-safe markup with variant/size data attributes and merges className', () => {
    const html = renderToStaticMarkup(
      <ActionButton variant="danger" size="sm" className="text-[14px]">
        移除
      </ActionButton>,
    );
    expect(html).toContain('type="button"');
    expect(html).toContain('data-variant="danger"');
    expect(html).toContain('data-size="sm"');
    expect(html).toContain('text-[14px]');
    expect(html).not.toContain('text-[12px]');
  });

  test('forwards ref, native props, and respects disabled state', () => {
    const holder: { current: HTMLButtonElement | null } = { current: null };
    let clicked = 0;
    const { getByRole } = render(
      <ActionButton
        ref={(el) => {
          holder.current = el;
        }}
        variant="primary"
        disabled
        onClick={() => {
          clicked += 1;
        }}
      >
        提交
      </ActionButton>,
    );
    const btn = getByRole('button', { name: '提交' });
    expect(holder.current).toBe(btn as HTMLButtonElement);
    fireEvent.click(btn);
    expect(clicked).toBe(0);
  });
});
