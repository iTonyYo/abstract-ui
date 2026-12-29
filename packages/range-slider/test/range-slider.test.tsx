import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { RangeSlider } from '../src/index.ts';

afterEach(cleanup);

describe('@qipao/range-slider', () => {
  test('renders range input and emits updates', () => {
    let seen = 0;
    const { getByRole } = render(
      <RangeSlider
        aria-label="段间距"
        min={4}
        max={36}
        value={16}
        onChange={(e) => {
          seen = Number(e.target.value);
        }}
      />,
    );
    const slider = getByRole('slider', { name: '段间距' });
    expect(slider.getAttribute('type')).toBe('range');
    fireEvent.change(slider, { target: { value: '24' } });
    expect(seen).toBe(24);
  });
});
