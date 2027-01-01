import type { Ref, SelectHTMLAttributes } from 'react';
import { cn } from '@qipao/class-merge';

export type SelectFieldSize = 'sm' | 'md';

export interface SelectFieldProps extends Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'size'
> {
  size?: SelectFieldSize;
  invalid?: boolean;
  ref?: Ref<HTMLSelectElement>;
}

const SIZE_CLASSES: Record<SelectFieldSize, string> = {
  sm: 'h-[28px] ps-[9px] pe-[24px] text-[12px]',
  md: 'h-[32px] ps-[10px] pe-[26px] text-[12.5px]',
};

/**
 * 原生下拉选择框原子：内置 SVG 尖角箭头（兼容 CSP `img-src data:`），零外部包裹节点与 margin。
 */
export function SelectField({
  size = 'md',
  invalid = false,
  className,
  ref,
  ...rest
}: SelectFieldProps) {
  return (
    <select
      ref={ref}
      data-slot="select-field"
      data-size={size}
      data-invalid={invalid ? 'true' : undefined}
      aria-invalid={invalid ? true : rest['aria-invalid']}
      className={cn(
        'm-0 box-border shrink-0 cursor-pointer appearance-none whitespace-nowrap rounded-aui-button border border-solid border-aui-border-strong bg-aui-surface bg-[length:12px_12px] bg-[position:right_8px_center] rtl:bg-[position:left_8px_center] bg-no-repeat font-aui-sans text-aui-ink outline-none transition-[background-color,border-color,box-shadow] duration-[120ms] ease-aui-standard',
        'bg-[url(data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2212%22%20height%3D%2212%22%20viewBox%3D%220%200%2016%2016%22%20fill%3D%22none%22%20stroke%3D%22%23a0a5ab%22%20stroke-width%3D%221.75%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M4%206l4%204%204-4%22%2F%3E%3C%2Fsvg%3E)]',
        'light:bg-[url(data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2212%22%20height%3D%2212%22%20viewBox%3D%220%200%2016%2016%22%20fill%3D%22none%22%20stroke%3D%22%235f6368%22%20stroke-width%3D%221.75%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M4%206l4%204%204-4%22%2F%3E%3C%2Fsvg%3E)]',
        'hover:bg-aui-hover focus-visible:border-aui-accent focus-visible:shadow-[0_0_0_2px_color-mix(in_srgb,var(--aui-accent-primary)_20%,transparent)]',
        'sketch:rounded-aui-control sketch:shadow-aui-btn',
        'disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none',
        SIZE_CLASSES[size],
        '[@media(hover:none)_and_(pointer:coarse)]:text-[16px]',
        invalid &&
          'border-aui-danger focus-visible:border-aui-danger focus-visible:shadow-[0_0_0_2px_var(--aui-danger-soft)]',
        className,
      )}
      {...rest}
    />
  );
}
