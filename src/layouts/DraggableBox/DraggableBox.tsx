import { useRef, type CSSProperties, type ReactNode } from 'react';
import Draggable from 'react-draggable';

export interface DraggablePosition {
  x: number;
  y: number;
}

export type DraggablePositioning = 'absolute' | 'relative';

export type DraggableBounds =
  | {
      left?: number;
      top?: number;
      right?: number;
      bottom?: number;
    }
  | string
  | false;

export interface DraggableBoxProps {
  width?: string | number;
  height?: string | number;
  /**
   * 定位模式：
   * - `absolute`（默认）：按 `defaultPosition` 绝对定位，适合自由悬浮小零件；
   * - `relative`：参与父级 Flex/Grid 排版（如居中弹窗），从自然位置按拖拽偏移移动。
   */
  positioning?: DraggablePositioning;
  defaultPosition?: DraggablePosition;
  handle?: string;
  cancel?: string;
  bounds?: DraggableBounds;
  disabled?: boolean;
  zIndex?: number;
  className?: string;
  children?: ReactNode;
  style?: CSSProperties;
}

/**
 * 原子布局组件：通用可拖拽容器（同时支持自由坐标浮窗与居中弹窗的相对位移拖拽）。
 */
function DraggableBox({
  width,
  height,
  positioning = 'absolute',
  defaultPosition = { x: 0, y: 0 },
  handle,
  cancel,
  bounds,
  disabled = false,
  zIndex,
  className,
  children,
  style,
}: DraggableBoxProps) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const resolvedZIndex =
    zIndex ?? (positioning === 'absolute' ? 10000 : undefined);

  const boxStyle: CSSProperties =
    positioning === 'relative'
      ? {
          width,
          height,
          position: 'relative',
          ...(resolvedZIndex !== undefined ? { zIndex: resolvedZIndex } : {}),
          ...style,
        }
      : {
          width,
          height,
          position: 'absolute',
          ...(resolvedZIndex !== undefined ? { zIndex: resolvedZIndex } : {}),
          top: defaultPosition.y,
          left: defaultPosition.x,
          ...style,
        };

  return (
    <Draggable
      nodeRef={nodeRef}
      handle={handle}
      cancel={cancel}
      bounds={bounds}
      disabled={disabled}
    >
      <div ref={nodeRef} className={className} style={boxStyle}>
        {children}
      </div>
    </Draggable>
  );
}

export default DraggableBox;
