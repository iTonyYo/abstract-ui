import type { ReactNode } from 'react';
import cn from 'classnames';

import { useHotkey } from 'layouts/HotkeyTrigger';

import './CenterOverlay.css';

export interface CenterOverlayProps {
  open: boolean;
  onClose: () => void;
  label?: string;
  backdrop?: ReactNode;
  children?: ReactNode;
  className?: string;
}

/**
 * 原子布局组件：居中模态定位层（仅负责遮罩挂载、屏幕居中、安全区边界与 Escape 关闭，
 * 窗体外观与内容由外部元素组件组合注入）。
 */
function CenterOverlay({
  open,
  onClose,
  label = '弹窗',
  backdrop,
  children,
  className = '',
}: CenterOverlayProps) {
  useHotkey('escape', onClose, { enabled: open, allowInInput: true });

  if (!open) {
    return null;
  }

  return (
    <div className={cn('center-overlay-root', className)}>
      {backdrop ? (
        <div className="center-overlay-backdrop">{backdrop}</div>
      ) : null}

      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="center-overlay-dialog"
      >
        {children}
      </div>
    </div>
  );
}

export default CenterOverlay;
