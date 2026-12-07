import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';
import merge from 'deepmerge';

export interface RoundCornerExpandedMaskProps extends HTMLAttributes<HTMLDivElement> {
  radius: string;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

const RoundCornerExpandedMask = ({
  radius,

  children,
  className = '',
  style = {},

  ...restProps
}: RoundCornerExpandedMaskProps) => (
  <div
    className={cn('round-corner-expanded-mask', className)}
    style={merge<CSSProperties>(
      {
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

export default RoundCornerExpandedMask;
