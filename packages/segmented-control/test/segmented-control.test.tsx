import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { SegmentedControl } from '../src/index.ts';

afterEach(cleanup);

describe('@qipao/segmented-control', () => {
  test('emits selected option and exposes aria-pressed, equal, and pending states', () => {
    let picked = 'a';
    const { getByRole } = render(
      <SegmentedControl
        ariaLabel="模式"
        equal
        pending
        options={[
          { label: '模式 A', value: 'a' },
          { label: '模式 B', value: 'b' },
        ]}
        value="a"
        onChange={(next) => {
          picked = next;
        }}
      />,
    );
    const group = getByRole('group', { name: '模式' });
    expect(group.getAttribute('data-equal')).toBe('true');
    expect(group.getAttribute('data-pending')).toBe('true');
    const btnA = getByRole('button', { name: '模式 A' });
    const btnB = getByRole('button', { name: '模式 B' });
    expect(btnA.getAttribute('aria-pressed')).toBe('true');
    expect(btnB.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(btnB);
    expect(picked).toBe('b');
  });
});
