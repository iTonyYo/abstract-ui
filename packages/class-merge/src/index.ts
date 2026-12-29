import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const AUI_COLORS = [
  'aui-canvas',
  'aui-app',
  'aui-rail',
  'aui-list',
  'aui-surface',
  'aui-card-selected',
  'aui-keycap',
  'aui-control',
  'aui-control-hover',
  'aui-hover',
  'aui-selection',
  'aui-border',
  'aui-border-strong',
  'aui-ink',
  'aui-ink-2',
  'aui-secondary',
  'aui-muted',
  'aui-subtle',
  'aui-accent',
  'aui-accent-contrast',
  'aui-accent-soft',
  'aui-danger',
  'aui-danger-soft',
  'aui-focus-ring',
  'aui-cta-bg',
  'aui-cta-ink',
  'aui-wash',
  'aui-wash-hover',
  'aui-highlight',
] as const;

const AUI_RADII = [
  'aui-control',
  'aui-kbd',
  'aui-button',
  'aui-button-primary',
  'aui-card',
  'aui-pill',
  'aui-window',
  'aui-modal',
  'aui-seg-active',
] as const;

const AUI_SHADOWS = [
  'aui-window',
  'aui-btn',
  'aui-cta',
  'aui-sheet',
  'aui-active-card',
  'aui-seg-active',
] as const;

const AUI_FONTS = ['aui-sans', 'aui-mono', 'aui-hand'] as const;

/**
 * 预注册 @qipao/theme-tokens 的自定义 Token 类组，防止 `text-aui-muted`
 * 与 `text-sm` / `text-[13px]` 等字号类在 tailwind-merge 中发生误合并。
 */
export const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      color: [...AUI_COLORS],
      radius: [...AUI_RADII],
      shadow: [...AUI_SHADOWS],
      font: [...AUI_FONTS],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export type { ClassValue };
