import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { GlassIconButton } from '../src/index.ts';

afterEach(cleanup);

describe('@qipao/glass-icon-button', () => {
  test('exposes surface, size, and active data attributes', () => {
    const { getByRole } = render(
      <GlassIconButton aria-label="搜索" surface="bare" size="sm" active>
        +
      </GlassIconButton>,
    );
    const btn = getByRole('button', { name: '搜索' });
    expect(btn.getAttribute('data-surface')).toBe('bare');
    expect(btn.getAttribute('data-size')).toBe('sm');
    expect(btn.getAttribute('data-active')).toBe('true');
    expect(btn.getAttribute('aria-pressed')).toBe('true');
  });
});
