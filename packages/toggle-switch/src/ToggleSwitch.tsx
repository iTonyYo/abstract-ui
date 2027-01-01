import type { ButtonHTMLAttributes, Ref } from 'react';
import { cn } from '@qipao/class-merge';

export type ToggleSwitchSize = 'sm' | 'md';

export interface ToggleSwitchProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'role' | 'onChange' | 'aria-checked'
> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  size?: ToggleSwitchSize;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * 开关切换原子：原生 `<button role="switch">`，内置键盘支持与 `data-state="checked" | "unchecked"`。
 */
export function ToggleSwitch({
  checked,
  onCheckedChange,
  size = 'md',
  disabled = false,
  type = 'button',
  className,
  onClick,
  ref,
  ...rest
}: ToggleSwitchProps) {
  const isSm = size === 'sm';
  return (
    <button
      ref={ref}
      type={type}
      role="switch"
      aria-checked={checked}
      data-slot="toggle-switch"
      data-state={checked ? 'checked' : 'unchecked'}
      data-size={size}
      disabled={disabled}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented && !disabled) {
          onCheckedChange(!checked);
        }
      }}
      className={cn(
        'relative m-0 box-border inline-flex shrink-0 cursor-pointer items-center rounded-full border-0 p-[2px] outline-none transition-[background-color,box-shadow] duration-[160ms] ease-aui-standard',
        'before:absolute before:inset-x-0 before:-inset-y-[3px] before:content-[""]',
        'focus-visible:shadow-[0_0_0_2px_color-mix(in_srgb,var(--aui-accent-primary)_45%,transparent)]',
        'disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transition-none',
        isSm ? 'h-[18px] w-[30px]' : 'h-[20px] w-[34px]',
        checked ? 'bg-aui-accent' : 'bg-aui-border-strong',
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden="true"
        data-slot="toggle-switch-thumb"
        className={cn(
          'pointer-events-none block rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.32)] transition-transform duration-[180ms] ease-aui-standard motion-reduce:transition-none',
          isSm ? 'h-[14px] w-[14px]' : 'h-[16px] w-[16px]',
          checked
            ? cn(
                'bg-aui-accent-contrast',
                isSm
                  ? 'translate-x-[12px] rtl:-translate-x-[12px]'
                  : 'translate-x-[14px] rtl:-translate-x-[14px]',
              )
            : 'translate-x-0 bg-white light:bg-white',
        )}
      />
    </button>
  );
}
