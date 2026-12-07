import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Glob } from 'bun';
import { resolve } from 'node:path';
import { cleanup, render } from '@testing-library/react';

const rootDir = resolve(import.meta.dirname, '..');
const storyFiles = [];

for await (const file of new Glob('src/**/*.stories.jsx').scan(rootDir)) {
  storyFiles.push(file);
}
storyFiles.sort();

let errorSpy;
let warnSpy;

beforeEach(() => {
  errorSpy = spyOn(console, 'error').mockImplementation(() => {});
  warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  expect(errorSpy.mock.calls).toEqual([]);
  expect(warnSpy.mock.calls).toEqual([]);
  errorSpy.mockRestore();
  warnSpy.mockRestore();
});

describe('all 29 Storybook CSF 4 stories render with zero errors and warnings', () => {
  test('discovers all 29 story modules', () => {
    expect(storyFiles.length).toBe(29);
  });

  for (const file of storyFiles) {
    test(file, async () => {
      const mod = await import(resolve(rootDir, file));
      const entries = Object.entries(mod).filter(([key]) => key !== 'default');
      expect(entries.length).toBeGreaterThan(0);

      for (const [, story] of entries) {
        expect(typeof story?.meta?.input?.title).toBe('string');
        expect(typeof story?.Component).toBe('function');

        const StoryComponent = story.Component;
        const { container, unmount } = render(<StoryComponent />);
        expect(container).toBeDefined();
        unmount();
      }
    });
  }
});
