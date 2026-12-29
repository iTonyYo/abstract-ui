import type { HTMLAttributes, Ref } from 'react';
import { cn } from '@qipao/class-merge';

export interface ModalBackdropProps extends HTMLAttributes<HTMLDivElement> {
  ref?: Ref<HTMLDivElement>;
}

/**
 * 居中模态遮罩层原子：负责定位与毛玻璃背板，不绑定业务逻辑与键盘监听。
 */
export function ModalBackdrop({ className, ref, ...rest }: ModalBackdropProps) {
  return (
    <div
      ref={ref}
      data-slot="modal-backdrop"
      className={cn(
        'fixed inset-0 z-[10050] box-border flex items-center justify-center bg-[rgba(0,0,0,0.46)] p-[16px] backdrop-blur-[6px] light:bg-[rgba(15,23,42,0.22)]',
        className,
      )}
      {...rest}
    />
  );
}

export interface ModalDialogProps extends HTMLAttributes<HTMLDivElement> {
  ref?: Ref<HTMLDivElement>;
}

/**
 * 模态卡片容器原子：零外部 margin，适配 default / sketch 非对称圆角与纸张投影。
 */
export function ModalDialog({
  role = 'dialog',
  className,
  ref,
  ...rest
}: ModalDialogProps) {
  return (
    <div
      ref={ref}
      role={role}
      aria-modal={
        role === 'dialog' || role === 'alertdialog' ? true : undefined
      }
      data-slot="modal-dialog"
      className={cn(
        'm-0 box-border w-full max-w-[480px] rounded-[12px] border border-solid border-aui-border bg-aui-surface p-[20px] font-aui-sans text-aui-ink shadow-[0_24px_60px_rgba(0,0,0,0.48)]',
        'light:shadow-[0_20px_56px_-18px_rgba(15,23,42,0.16),0_2px_8px_rgba(15,23,42,0.05)]',
        'sketch:rounded-aui-modal sketch:border-aui-border-strong sketch:shadow-aui-sheet',
        className,
      )}
      {...rest}
    />
  );
}
