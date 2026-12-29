import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { TextInput } from '../src/index.ts';

afterEach(cleanup);

describe('@qipao/text-input', () => {
  test('renders size and invalid attributes cleanly', () => {
    const { getByLabelText } = render(
      <TextInput aria-label="标题" size="sm" invalid defaultValue="abc" />,
    );
    const input = getByLabelText('标题') as HTMLInputElement;
    expect(input.getAttribute('data-size')).toBe('sm');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.value).toBe('abc');
  });
});
