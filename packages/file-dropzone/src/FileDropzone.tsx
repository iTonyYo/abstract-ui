import type { ButtonHTMLAttributes, Ref } from 'react';
import { cn } from '@qipao/class-merge';

export interface FileDropzoneProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  dragOver?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * 文件拖拽上传区原子：原生 button 语义保证键盘可聚焦，内置 dragOver 与 disabled 数据属性。
 */
export function FileDropzone({
  dragOver = false,
  disabled = false,
  type = 'button',
  className,
  ref,
  ...rest
}: FileDropzoneProps) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      data-slot="file-dropzone"
      data-dragover={dragOver ? 'true' : 'false'}
      data-disabled={disabled ? 'true' : undefined}
      className={cn(
        'm-0 box-border flex w-full cursor-pointer flex-col items-center justify-center gap-[8px] rounded-[12px] border-[1.5px] border-dashed border-aui-border-strong bg-[rgba(255,255,255,0.025)] px-[20px] py-[28px] text-center font-aui-sans text-aui-ink outline-none transition-[border-color,background-color,transform] duration-[140ms] ease-aui-standard',
        'light:bg-[rgba(32,33,36,0.02)] sketch:rounded-aui-card sketch:shadow-aui-btn',
        'hover:border-aui-accent hover:bg-aui-accent-soft',
        'focus-visible:outline-2 focus-visible:outline-offset-[1px] focus-visible:outline-[color-mix(in_srgb,var(--aui-accent-primary)_60%,transparent)]',
        'disabled:pointer-events-none disabled:cursor-default disabled:opacity-65 motion-reduce:transition-none',
        dragOver && 'border-aui-accent bg-aui-accent-soft',
        className,
      )}
      {...rest}
    />
  );
}
