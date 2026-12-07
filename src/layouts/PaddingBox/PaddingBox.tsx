import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';
import merge from 'deepmerge';

export interface PaddingBoxProps extends HTMLAttributes<HTMLDivElement> {
  width?: string | number;
  height?: string | number;
  padding?: string | number;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

const PaddingBox = ({
  width = '100%',
  height = 'auto',

  padding = 0,

  children,

  className = '',
  style = {},

  ...restProps
}: PaddingBoxProps) => (
  <div
    className={cn('padding-box', className)}
    style={merge<CSSProperties>(
      {
        boxSizing: 'border-box',

        width,
        height,
        padding,
      },
      style,
    )}
    {...restProps}
  >
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      {children}
    </div>
  </div>
);

export default PaddingBox;
