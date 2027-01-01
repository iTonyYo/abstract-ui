import type { ButtonHTMLAttributes, Ref } from 'react';
import { cn } from '@qipao/class-merge';

export type GlassIconButtonSize = 'sm' | 'md';
export type GlassIconButtonSurface = 'bare' | 'frosted';

export interface GlassIconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: GlassIconButtonSize;
  active?: boolean;
  surface?: GlassIconButtonSurface;
  ref?: Ref<HTMLButtonElement>;
}

const SIZE_CLASSES: Record<GlassIconButtonSize, string> = {
  sm: 'h-[28px] w-[28px]',
  md: 'h-[30px] w-[30px]',
};

const SURFACE_CLASSES: Record<GlassIconButtonSurface, string> = {
  frosted:
    'border-aui-border-strong bg-[color-mix(in_srgb,var(--aui-surface-elevated)_88%,transparent)] shadow-[0_1px_4px_rgba(0,0,0,0.24),inset_0_0.5px_0_rgba(255,255,255,0.08)] backdrop-blur-[20px] backdrop-saturate-[180%] hover:border-[color-mix(in_srgb,var(--aui-text-primary)_22%,transparent)] hover:bg-[color-mix(in_srgb,var(--aui-surface-elevated)_94%,var(--aui-text-primary)_6%)] light:border-[rgba(32,33,36,0.14)] light:bg-[rgba(255,255,255,0.92)] light:shadow-[0_1px_3px_rgba(32,33,36,0.07)] light:hover:border-[rgba(32,33,36,0.24)] light:hover:bg-white sketch:rounded-aui-button',
  bare: 'border-transparent bg-transparent shadow-none hover:border-aui-border hover:bg-aui-hover sketch:rounded-aui-button',
};

/**
 * 毛玻璃 / 裸态图标按钮原子：内建伪元素外扩 3px 点击热区，不改变布局占位盒。
 */
export function GlassIconButton({
  size = 'md',
  active,
  surface = 'frosted',
  type = 'button',
  className,
  ref,
  ...rest
}: GlassIconButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      data-slot="glass-icon-button"
      data-size={size}
      data-surface={surface}
      data-active={active ? 'true' : 'false'}
      aria-pressed={rest['aria-pressed'] ?? (active !== undefined ? active : undefined)}
      className={cn(
        'relative m-0 box-border inline-flex shrink-0 cursor-pointer select-none items-center justify-center rounded-full border border-solid p-0 text-aui-ink-2 outline-none transition-[transform,background-color,color,border-color] duration-[120ms] ease-aui-standard',
        'before:pointer-events-auto before:absolute before:-inset-[3px] before:rounded-[inherit] before:content-[""]',
        'hover:text-aui-ink active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-offset-[1px] focus-visible:outline-[color-mix(in_srgb,var(--aui-accent-primary)_60%,transparent)]',
        'disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100 motion-reduce:transition-none',
        SURFACE_CLASSES[surface],
        SIZE_CLASSES[size],
        active &&
          'bg-[color-mix(in_srgb,var(--aui-accent-primary)_24%,rgba(255,255,255,0.08))] text-[color-mix(in_srgb,var(--aui-accent-primary)_42%,#ffffff)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--aui-accent-primary)_44%,transparent)] light:bg-[color-mix(in_srgb,var(--aui-accent-primary)_14%,#ffffff)] light:text-[color-mix(in_srgb,var(--aui-accent-primary)_50%,var(--aui-text-primary))] light:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--aui-accent-primary)_34%,transparent)]',
        className,
      )}
      {...rest}
    />
  );
}
