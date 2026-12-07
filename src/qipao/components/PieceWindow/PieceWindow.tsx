import {
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import cn from 'classnames';
import merge from 'deepmerge';
import Draggable from 'react-draggable';

import RoundCornerShrinkMask from 'components/RoundCornerShrinkMask';
import PaddingBox from 'layouts/PaddingBox';

import TitleBar from './TitleBar';

import './PieceWindow.css';

export interface PieceWindowPosition {
  x: number;
  y: number;
}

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
}: PieceWindowProps) => {
  const nodeRef = useRef<HTMLDivElement>(null);

  return (
    <Draggable handle=".piece-name" nodeRef={nodeRef}>
      <div
        ref={nodeRef}
        style={{
          width: w,
          height: h,
          position: 'absolute',
          zIndex: 10000,
          top: defaultPosition.y,
          left: defaultPosition.x,
        }}
      >
        <RoundCornerShrinkMask
          radius="6px"
          className={cn('unselectable piece-window', className)}
          {...restProps}
        >
          <PaddingBox
            padding="30px 0 0 0"
            style={merge<CSSProperties>(
              {
                width: w,
                height: h,
              },
              style,
            )}
          >
            <TitleBar onClose={onClose}>{name}</TitleBar>

            {children}
          </PaddingBox>
        </RoundCornerShrinkMask>
      </div>
    </Draggable>
  );
};

export default PieceWindow;
