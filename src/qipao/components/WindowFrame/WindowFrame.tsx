import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import RoundCornerShrinkMask from 'components/RoundCornerShrinkMask';
import TitleBar from 'components/PieceWindow/TitleBar';
import PaddingBox from 'layouts/PaddingBox';

import './WindowFrame.css';

/** WindowFrame 标题栏拖拽手柄默认选择器（避开右上角关闭按钮） */
export const WINDOW_FRAME_DRAG_HANDLE = '.piece-name';

export interface WindowFrameProps extends HTMLAttributes<HTMLDivElement> {
  width: string;
  height?: string;
  title: string;
  draggableHandle?: boolean;
  onClose?: () => void;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

/**
 * 原子元素组件：深色圆角窗体外壳（从既有 PieceWindow 中拆离的纯外观层，
 * 不含定位与拖拽声明，可自由放进 DraggableBox 或 CenterOverlay）。
 */
function WindowFrame({
  width,
  height,
  title,
  draggableHandle = false,
  onClose = () => {},
  children,
  className = '',
  style = {},
  ...restProps
}: WindowFrameProps) {
  return (
    <RoundCornerShrinkMask
      radius="6px"
      className={cn('unselectable window-frame', className)}
      {...restProps}
    >
      <PaddingBox
        padding="30px 0 0 0"
        style={{
          width,
          height,
          maxWidth: '100%',
          ...style,
        }}
      >
        <TitleBar draggable={draggableHandle} onClose={onClose}>
          {title}
        </TitleBar>

        {children}
      </PaddingBox>
    </RoundCornerShrinkMask>
  );
}

export default WindowFrame;
