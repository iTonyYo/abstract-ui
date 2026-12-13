import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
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
const guideFiles: string[] = [];

for await (const file of new Glob('src/**/*.stories.tsx').scan(rootDir)) {
  storyFiles.push(file);
}
storyFiles.sort();

for await (const file of new Glob('src/guides/*.mdx').scan(rootDir)) {
  guideFiles.push(file);
}
guideFiles.sort();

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

describe('all 53 Storybook CSF 4 stories and 4 UX guides verify cleanly', () => {
  test('discovers all 53 story modules and 4 MDX UX guides', () => {
    expect(storyFiles.length).toBe(53);
    expect(guideFiles.length).toBe(4);
    for (const guide of guideFiles) {
      const content = readFileSync(resolve(rootDir, guide), 'utf8');
      expect(content).toMatch(/<Meta title="指南\/.+" \/>/);
      expect(content).not.toMatch(/^\|[\s:-]+\|/m);
    }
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
