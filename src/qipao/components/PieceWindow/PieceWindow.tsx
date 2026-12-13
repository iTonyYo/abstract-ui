import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import WindowFrame, { WINDOW_FRAME_DRAG_HANDLE } from 'components/WindowFrame';
import DraggableBox, { type DraggablePosition } from 'layouts/DraggableBox';

export type PieceWindowPosition = DraggablePosition;

export interface PieceWindowProps extends HTMLAttributes<HTMLDivElement> {
  w: string;
  h?: string;
  name: string;
  children?: ReactNode;
  defaultPosition?: PieceWindowPosition;
  onClose?: () => void;
  className?: string;
  style?: CSSProperties;
}

/**
 * 组合组件：由原子布局 <DraggableBox /> 与原子外观 <WindowFrame /> 组合而成的可拖拽浮窗。
 */
const PieceWindow = ({
  w,
  h,
  name,
  children,
  defaultPosition = { x: 0, y: 0 },
  onClose = () => {},
  className = '',
  style = {},
  ...restProps
}: PieceWindowProps) => (
  <DraggableBox
    width={w}
    height={h}
    defaultPosition={defaultPosition}
    handle={WINDOW_FRAME_DRAG_HANDLE}
    cancel=".btn-close-piece-window"
  >
    <WindowFrame
      width={w}
      height={h}
      title={name}
      draggableHandle
      onClose={onClose}
      className={cn('piece-window', className)}
      style={style}
      {...restProps}
    >
      {children}
    </WindowFrame>
  </DraggableBox>
);

export default PieceWindow;
