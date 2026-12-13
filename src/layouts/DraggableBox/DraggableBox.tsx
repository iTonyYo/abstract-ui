import { useRef, type CSSProperties, type ReactNode } from 'react';
import Draggable from 'react-draggable';

export interface DraggablePosition {
  x: number;
  y: number;
}

export interface DraggableBoxProps {
  width?: string | number;
  height?: string | number;
  defaultPosition?: DraggablePosition;
  handle?: string;
  zIndex?: number;
  children?: ReactNode;
  style?: CSSProperties;
}

/**
 * 原子布局组件：可拖拽绝对定位容器（从既有 PieceWindow 中剥离出的纯定位/拖拽能力）。
 */
function DraggableBox({
  width,
  height,
  defaultPosition = { x: 0, y: 0 },
  handle,
  zIndex = 10000,
  children,
  style,
}: DraggableBoxProps) {
  const nodeRef = useRef<HTMLDivElement>(null);

  return (
    <Draggable nodeRef={nodeRef} handle={handle}>
      <div
        ref={nodeRef}
        style={{
          width,
          height,
          position: 'absolute',
          zIndex,
          top: defaultPosition.y,
          left: defaultPosition.x,
          ...style,
        }}
      >
        {children}
      </div>
    </Draggable>
  );
}

export default DraggableBox;
