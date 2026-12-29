import { describe, expect, test } from 'bun:test';
import { cn } from '../src/index.ts';

describe('@qipao/class-merge', () => {
  test('never collides aui semantic colors with font-size utilities', () => {
    expect(cn('text-sm', 'text-aui-muted')).toBe('text-sm text-aui-muted');
    expect(cn('text-aui-ink', 'text-[13px]')).toBe('text-aui-ink text-[13px]');
    expect(cn('text-aui-muted', 'text-aui-ink')).toBe('text-aui-ink');
    expect(cn('text-aui-accent', 'text-red-500')).toBe('text-red-500');
  });

  test('merges custom aui radius, shadow, and font token groups deterministically', () => {
    expect(cn('rounded-aui-button', 'rounded-aui-pill')).toBe(
      'rounded-aui-pill',
    );
    expect(cn('rounded-aui-control', 'rounded-lg')).toBe('rounded-lg');
    expect(cn('shadow-aui-btn', 'shadow-aui-cta')).toBe('shadow-aui-cta');
    expect(cn('font-aui-sans', 'font-aui-hand')).toBe('font-aui-hand');
    expect(cn('bg-aui-surface', 'bg-aui-hover')).toBe('bg-aui-hover');
    expect(cn('border-aui-border', 'border-aui-border-strong')).toBe(
      'border-aui-border-strong',
    );
  });

  test('supports clsx conditionals and falsy filtering', () => {
    expect(
      cn('px-[12px]', false, null, undefined, { 'opacity-50': true }),
    ).toBe('px-[12px] opacity-50');
  });
});
