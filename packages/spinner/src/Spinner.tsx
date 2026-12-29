import type { HTMLAttributes, Ref } from 'react';
import { cn } from '@qipao/class-merge';

export type SpinnerSize = 'xs' | 'sm' | 'md';

export interface SpinnerProps extends HTMLAttributes<HTMLSpanElement> {
  size?: SpinnerSize;
  ref?: Ref<HTMLSpanElement>;
}

const SIZE_CLASSES: Record<SpinnerSize, string> = {
  xs: 'h-[11px] w-[11px] border-[1.5px]',
  sm: 'h-[12px] w-[12px] border-[1.75px]',
  md: 'h-[16px] w-[16px] border-[2px]',
};

/**
 * 轻量加载指示器原子：跟随 currentColor，遵循 `prefers-reduced-motion`。
 */
export function Spinner({
  size = 'sm',
  role = 'status',
  className,
  ref,
  ...rest
}: SpinnerProps) {
  return (
    <span
      ref={ref}
      role={role}
      aria-label={rest['aria-label'] ?? '加载中'}
      data-slot="spinner"
      data-size={size}
      className={cn(
        'm-0 box-border inline-block shrink-0 animate-spin rounded-full border-solid border-[color-mix(in_srgb,currentColor_26%,transparent)] border-t-current motion-reduce:animate-none',
        SIZE_CLASSES[size],
        className,
      )}
      {...rest}
    />
  );
}
