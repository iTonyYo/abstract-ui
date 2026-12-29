import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { SettingCard, SettingRow } from '../src/index.ts';

afterEach(cleanup);

describe('@qipao/setting-card', () => {
  test('renders card and row slots with orientation data attribute', () => {
    const { container } = render(
      <SettingCard>
        <SettingRow>Row 1</SettingRow>
        <SettingRow orientation="column">Row 2</SettingRow>
      </SettingCard>,
    );
    expect(
      container.querySelector('[data-slot="setting-card"]'),
    ).not.toBeNull();
    const rows = container.querySelectorAll('[data-slot="setting-row"]');
    expect(rows.length).toBe(2);
    expect(rows[0]?.getAttribute('data-orientation')).toBe('row');
    expect(rows[1]?.getAttribute('data-orientation')).toBe('column');
  });
});
