import type { ButtonHTMLAttributes, Ref } from 'react';
import { cn } from '@qipao/class-merge';

export type ActionButtonVariant = 'secondary' | 'primary' | 'danger' | 'ghost';
export type ActionButtonSize = 'sm' | 'md';

export interface ActionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ActionButtonVariant;
  size?: ActionButtonSize;
  ref?: Ref<HTMLButtonElement>;
}

const SIZE_CLASSES: Record<ActionButtonSize, string> = {
  sm: 'h-[28px] px-[10px] text-[12px] gap-[4px]',
  md: 'h-[32px] px-[12px] text-[12.5px] gap-[5px]',
};

const VARIANT_CLASSES: Record<ActionButtonVariant, string> = {
  secondary:
    'border-aui-border-strong bg-aui-surface text-aui-ink hover:bg-aui-hover sketch:rounded-aui-button sketch:shadow-aui-btn',
  primary:
    'border-aui-cta-bg bg-aui-cta-bg text-aui-cta-ink hover:opacity-90 sketch:rounded-aui-button-primary sketch:shadow-aui-cta sketch:hover:opacity-100 sketch:hover:brightness-[1.06] sketch:hover:-translate-y-[0.5px] sketch:hover:-rotate-[0.35deg]',
  danger:
    'border-[color-mix(in_srgb,var(--aui-danger)_42%,transparent)] bg-aui-danger-soft text-[color-mix(in_srgb,var(--aui-danger)_82%,#ffffff)] light:text-[color-mix(in_srgb,var(--aui-danger)_88%,#000000)] hover:bg-aui-danger hover:border-aui-danger hover:text-[#18191b] light:hover:text-white sketch:rounded-aui-button sketch:shadow-aui-btn',
  ghost:
    'border-transparent bg-transparent text-aui-ink-2 hover:bg-aui-hover hover:text-aui-ink',
};

/**
 * 通用操作按钮原子：零外部 margin 与定位，完整适配 default / sketch 亮暗四态，无内部 Hook（RSC 安全）。
 */
export function ActionButton({
  variant = 'secondary',
  size = 'md',
  type = 'button',
  className,
  ref,
  ...rest
}: ActionButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      data-slot="action-button"
      data-variant={variant}
      data-size={size}
      className={cn(
        'm-0 box-border inline-flex shrink-0 cursor-pointer select-none items-center justify-center whitespace-nowrap rounded-aui-button border border-solid font-medium leading-none outline-none transition-[background-color,border-color,color,opacity,box-shadow,transform,filter] duration-[120ms] ease-aui-standard',
        'font-aui-sans focus-visible:outline-2 focus-visible:outline-offset-[1px] focus-visible:outline-[color-mix(in_srgb,var(--aui-accent-primary)_60%,transparent)]',
        'disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:transform-none motion-reduce:transition-none',
        SIZE_CLASSES[size],
        VARIANT_CLASSES[variant],
        className,
      )}
      {...rest}
    />
  );
}
