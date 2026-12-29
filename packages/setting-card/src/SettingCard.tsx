import type { HTMLAttributes, Ref } from 'react';
import { cn } from '@qipao/class-merge';

export interface SettingCardProps extends HTMLAttributes<HTMLDivElement> {
  ref?: Ref<HTMLDivElement>;
}

/**
 * 设置分组卡片原子：自动为相邻 `SettingRow` 添加 1px 分隔线，零外部 margin。
 */
export function SettingCard({ className, ref, ...rest }: SettingCardProps) {
  return (
    <div
      ref={ref}
      data-slot="setting-card"
      className={cn(
        'm-0 box-border shrink-0 overflow-hidden rounded-[11px] border border-solid border-aui-border bg-[color-mix(in_srgb,var(--aui-text-primary)_3%,transparent)]',
        'light:bg-[color-mix(in_srgb,var(--aui-text-primary)_2.5%,var(--aui-surface-elevated))]',
        'sketch:rounded-aui-card sketch:border-aui-border-strong',
        className,
      )}
      {...rest}
    />
  );
}

export type SettingRowOrientation = 'row' | 'column';

export interface SettingRowProps extends HTMLAttributes<HTMLDivElement> {
  orientation?: SettingRowOrientation;
  ref?: Ref<HTMLDivElement>;
}

export function SettingRow({
  orientation = 'row',
  className,
  ref,
  ...rest
}: SettingRowProps) {
  return (
    <div
      ref={ref}
      data-slot="setting-row"
      data-orientation={orientation}
      className={cn(
        'm-0 box-border flex px-[14px] py-[11px]',
        '[&+[data-slot=setting-row]]:border-x-0 [&+[data-slot=setting-row]]:border-b-0 [&+[data-slot=setting-row]]:border-t [&+[data-slot=setting-row]]:border-solid [&+[data-slot=setting-row]]:border-t-aui-border',
        orientation === 'column'
          ? 'flex-col items-stretch gap-[9px]'
          : 'items-center justify-between gap-[14px]',
        className,
      )}
      {...rest}
    />
  );
}
