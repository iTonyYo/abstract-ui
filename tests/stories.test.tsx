import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Glob } from 'bun';
import { resolve } from 'node:path';
import type { ComponentType } from 'react';
import { cleanup, render } from '@testing-library/react';

interface Csf4StoryExport {
  meta?: {
    input?: {
      title?: string;
    };
  };
  input?: {
    play?: unknown;
  };
  Component?: ComponentType;
}

const rootDir = resolve(import.meta.dirname, '..');
const storyFiles: string[] = [];

for await (const file of new Glob('src/**/*.stories.tsx').scan(rootDir)) {
  storyFiles.push(file);
}
storyFiles.sort();

let errorSpy: ReturnType<typeof spyOn>;
let warnSpy: ReturnType<typeof spyOn>;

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

describe('all 35 Storybook CSF 4 stories render with zero errors and warnings', () => {
  test('discovers all 35 story modules', () => {
    expect(storyFiles.length).toBe(35);
  });

  for (const file of storyFiles) {
    test(file, async () => {
      const mod = (await import(resolve(rootDir, file))) as Record<
        string,
        Csf4StoryExport
      >;
      const entries = Object.entries(mod).filter(([key]) => key !== 'default');
      expect(entries.length).toBeGreaterThan(0);

      for (const [, story] of entries) {
        expect(typeof story?.meta?.input?.title).toBe('string');
        expect(typeof story?.Component).toBe('function');
        expect(typeof story?.input?.play).toBe('function');

        const StoryComponent = story.Component as ComponentType;
        const { container, unmount } = render(<StoryComponent />);
        expect(container).toBeDefined();
        unmount();
      }
    });
  }
});
