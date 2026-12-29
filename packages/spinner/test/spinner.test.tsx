import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { Spinner } from '../src/index.ts';

afterEach(cleanup);

describe('@qipao/spinner', () => {
  test('renders status role, size data attribute, and reduced-motion guard', () => {
    const { getByRole } = render(<Spinner size="md" aria-label="同步中" />);
    const el = getByRole('status', { name: '同步中' });
    expect(el.getAttribute('data-size')).toBe('md');
    expect(el.className).toContain('motion-reduce:animate-none');
  });
});
