import type { ReactNode, Ref } from 'react';
import { cn } from '@qipao/class-merge';

export interface SegmentedOption<T extends string | number | boolean> {
  label: ReactNode;
  value: T;
  disabled?: boolean;
  title?: string;
}

export interface SegmentedControlProps<T extends string | number | boolean> {
  ariaLabel: string;
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  equal?: boolean;
  pending?: boolean;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  ref?: Ref<HTMLDivElement>;
}

/**
 * 分段控制器原子：支持等宽网格（equal）、提交态（pending）、键盘聚焦与 sketch 手绘凹槽风格。
 */
export function SegmentedControl<T extends string | number | boolean>({
  ariaLabel,
  options,
  value,
  onChange,
  equal = false,
  pending = false,
  disabled = false,
  size = 'md',
  className,
  ref,
}: SegmentedControlProps<T>) {
  return (
    <div
      ref={ref}
      role="group"
      aria-label={ariaLabel}
      aria-busy={pending ? true : undefined}
      data-slot="segmented-control"
      data-equal={equal ? 'true' : 'false'}
      data-pending={pending ? 'true' : 'false'}
      className={cn(
        'm-0 box-border gap-[2px] rounded-aui-button border border-solid border-aui-border bg-[rgba(255,255,255,0.06)] p-[2px]',
        'light:bg-[rgba(32,33,36,0.06)] sketch:rounded-aui-control sketch:border-aui-border-strong sketch:bg-aui-list sketch:shadow-aui-btn',
        equal
          ? 'grid w-full auto-cols-fr grid-flow-col'
          : 'inline-flex items-center',
        pending && 'opacity-70',
        className,
      )}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        const isDisabled = disabled || opt.disabled;
        return (
          <button
            key={String(opt.value)}
            type="button"
            title={opt.title}
            aria-pressed={active}
            data-slot="segmented-item"
            data-state={active ? 'active' : 'inactive'}
            disabled={isDisabled}
            onClick={() => onChange(opt.value)}
            className={cn(
              'm-0 box-border inline-flex shrink-0 cursor-pointer select-none items-center justify-center whitespace-nowrap rounded-[6px] border-0 bg-transparent font-aui-sans leading-none outline-none transition-[background-color,color,box-shadow] duration-[120ms] ease-aui-standard',
              'focus-visible:outline-2 focus-visible:outline-offset-[1px] focus-visible:outline-[color-mix(in_srgb,var(--aui-accent-primary)_60%,transparent)]',
              'disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transition-none',
              size === 'sm' ? 'h-[24px] text-[12px]' : 'h-[26px] text-[12.5px]',
              equal ? 'px-[8px] font-medium' : 'px-[12px]',
              active
                ? cn(
                    'bg-[rgba(255,255,255,0.12)] text-aui-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.1),0_1px_3px_rgba(0,0,0,0.28)]',
                    'light:bg-white light:shadow-[0_1px_3px_rgba(32,33,36,0.14)]',
                    'sketch:rounded-aui-seg-active sketch:bg-aui-surface sketch:shadow-aui-seg-active',
                    equal ? 'font-medium' : 'font-semibold',
                  )
                : 'text-aui-muted hover:text-aui-ink',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
