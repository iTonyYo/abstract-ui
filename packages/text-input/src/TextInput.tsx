import type { InputHTMLAttributes, Ref } from 'react';
import { cn } from '@qipao/class-merge';

export type TextInputSize = 'sm' | 'md';

export interface TextInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'size'
> {
  size?: TextInputSize;
  invalid?: boolean;
  ref?: Ref<HTMLInputElement>;
}

const SIZE_CLASSES: Record<TextInputSize, string> = {
  sm: 'h-[30px] px-[9px] text-[12.5px] rounded-[7px]',
  md: 'h-[32px] px-[10px] text-[13px] rounded-aui-button',
};

/**
 * 单行文本输入原子：无外部 margin 与定位，完整适配 default / sketch 与 iOS 安全字号覆写。
 */
export function TextInput({
  size = 'md',
  invalid = false,
  type = 'text',
  className,
  ref,
  ...rest
}: TextInputProps) {
  return (
    <input
      ref={ref}
      type={type}
      data-slot="text-input"
      data-size={size}
      data-invalid={invalid ? 'true' : undefined}
      aria-invalid={invalid ? true : rest['aria-invalid']}
      className={cn(
        'm-0 box-border min-w-0 border border-solid border-aui-border-strong bg-[rgba(255,255,255,0.035)] font-aui-sans text-aui-ink outline-none transition-[border-color,box-shadow,background-color] duration-[120ms] ease-aui-standard',
        'placeholder:text-aui-muted light:bg-[rgba(32,33,36,0.03)]',
        'focus:border-aui-accent focus:shadow-[0_0_0_2px_color-mix(in_srgb,var(--aui-accent-primary)_20%,transparent)]',
        'sketch:rounded-aui-control sketch:shadow-aui-btn',
        'disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none',
        SIZE_CLASSES[size],
        !rest.readOnly && '[@media(hover:none)_and_(pointer:coarse)]:text-[16px]',
        invalid &&
          'border-aui-danger focus:border-aui-danger focus:shadow-[0_0_0_2px_var(--aui-danger-soft)]',
        className,
      )}
      {...rest}
    />
  );
}
