import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import merge from 'deepmerge';
import cn from 'classnames';

export interface RoundCornerShrinkMaskProps extends HTMLAttributes<HTMLDivElement> {
  radius: string;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

function RoundCornerShrinkMask({
  radius,
  children,
  className = '',
  style = {},
  ...restProps
}: RoundCornerShrinkMaskProps) {
  return (
    <div
      className={cn('round-corner-shrink-mask', className)}
      style={merge<CSSProperties>(
        {
          display: 'inline-block',
          overflow: 'hidden',
          borderRadius: radius,
        },
        style,
      )}
      {...restProps}
    >
      {children}
    </div>
  );
}

export default RoundCornerShrinkMask;
