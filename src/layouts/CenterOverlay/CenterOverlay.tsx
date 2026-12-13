import type { ReactNode } from 'react';
import cn from 'classnames';

import DraggableBox, { type DraggableBounds } from 'layouts/DraggableBox';
import { useHotkey } from 'layouts/HotkeyTrigger';

import './CenterOverlay.css';

const DEFAULT_DRAG_CANCEL =
  'button, input, textarea, select, a, [contenteditable="true"]';

export interface CenterOverlayProps {
  open: boolean;
  onClose: () => void;
  label?: string;
  backdrop?: ReactNode;
  /** 是否允许在视口安全区内拖拽移动；传入 dragHandle 时自动启用 */
  draggable?: boolean;
  /** 拖拽手柄选择器（如 '.piece-name'）；未传且 draggable=true 时整窗可拖 */
  dragHandle?: string;
  /** 排除触发拖拽的交互元素选择器 */
  dragCancel?: string;
  /** 拖拽活动边界，默认限制在遮罩安全区内（'parent'） */
  dragBounds?: DraggableBounds;
  children?: ReactNode;
  className?: string;
}

/**
 * 原子布局组件：居中模态定位层（负责遮罩挂载、屏幕居中、安全区边界、Escape 关闭
 * 与可选相对位移拖拽；窗体外观与内容由外部元素组件组合注入）。
 */
function CenterOverlay({
  open,
  onClose,
  label = '弹窗',
  backdrop,
  draggable = false,
  dragHandle,
  dragCancel = DEFAULT_DRAG_CANCEL,
  dragBounds = 'parent',
  children,
  className = '',
}: CenterOverlayProps) {
  useHotkey('escape', onClose, { enabled: open, allowInInput: true });

  if (!open) {
    return null;
  }

  const isDraggable = Boolean(draggable || dragHandle);
  const dialogNode = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className="center-overlay-dialog"
    >
      {children}
    </div>
  );

  return (
    <div className={cn('center-overlay-root', className)}>
      {backdrop ? (
        <div className="center-overlay-backdrop">{backdrop}</div>
      ) : null}

      {isDraggable ? (
        <DraggableBox
          positioning="relative"
          handle={dragHandle}
          cancel={dragCancel}
          bounds={dragBounds}
          className="center-overlay-draggable"
        >
          {dialogNode}
        </DraggableBox>
      ) : (
        dialogNode
      )}
    </div>
  );
}

export default CenterOverlay;
