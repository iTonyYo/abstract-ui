import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { SelectField } from '../src/index.ts';

afterEach(cleanup);

describe('@qipao/select-field', () => {
  test('renders options and exposes data attributes', () => {
    const { getByLabelText } = render(
      <SelectField aria-label="格式" size="sm" defaultValue="png">
        <option value="png">PNG</option>
        <option value="webp">WebP</option>
      </SelectField>,
    );
    const sel = getByLabelText('格式') as HTMLSelectElement;
    expect(sel.value).toBe('png');
    expect(sel.getAttribute('data-size')).toBe('sm');
  });
});
