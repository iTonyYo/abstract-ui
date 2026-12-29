import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { ToggleSwitch } from '../src/index.ts';

afterEach(cleanup);

describe('@qipao/toggle-switch', () => {
  test('toggles checked state and sets data-state attribute', () => {
    let nextVal: boolean | undefined;
    const { getByRole } = render(
      <ToggleSwitch
        aria-label="启用元件"
        checked={false}
        onCheckedChange={(val) => {
          nextVal = val;
        }}
      />,
    );
    const sw = getByRole('switch', { name: '启用元件' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(sw.getAttribute('data-state')).toBe('unchecked');
    fireEvent.click(sw);
    expect(nextVal).toBe(true);
  });
});
