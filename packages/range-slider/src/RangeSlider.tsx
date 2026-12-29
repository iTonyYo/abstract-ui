import type { InputHTMLAttributes, Ref } from 'react';
import { cn } from '@qipao/class-merge';

export interface RangeSliderProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type'
> {
  ref?: Ref<HTMLInputElement>;
}

/**
 * 连续值滑块原子：零额外 DOM 包裹，独立声明 WebKit / Gecko thumb 伪元素并响应 `prefers-reduced-motion`。
 */
export function RangeSlider({ className, ref, ...rest }: RangeSliderProps) {
  return (
    <input
      ref={ref}
      type="range"
      data-slot="range-slider"
      className={cn(
        'm-0 box-border h-[4px] min-w-0 cursor-pointer appearance-none rounded-full border-0 bg-aui-border-strong p-0 outline-none',
        'focus-visible:outline-2 focus-visible:outline-offset-[4px] focus-visible:outline-[color-mix(in_srgb,var(--aui-accent-primary)_55%,transparent)]',
        '[&::-webkit-slider-thumb]:h-[14px] [&::-webkit-slider-thumb]:w-[14px] [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-[1.5px] [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-aui-surface [&::-webkit-slider-thumb]:bg-aui-accent [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.32)] [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:duration-[110ms] [&::-webkit-slider-thumb]:hover:scale-[1.12] motion-reduce:[&::-webkit-slider-thumb]:transition-none',
        '[&::-moz-range-thumb]:h-[14px] [&::-moz-range-thumb]:w-[14px] [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-[1.5px] [&::-moz-range-thumb]:border-solid [&::-moz-range-thumb]:border-aui-surface [&::-moz-range-thumb]:bg-aui-accent [&::-moz-range-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.32)] motion-reduce:[&::-moz-range-thumb]:transition-none',
        'disabled:cursor-not-allowed disabled:opacity-45',
        className,
      )}
      {...rest}
    />
  );
}
