import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import merge from 'utilities/merge';

export interface CircleProps extends HTMLAttributes<HTMLDivElement> {
  /** 直径 */
  size: string;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

function Circle({
  size,
  children,
  className = '',
  style = {},
  ...restProps
}: CircleProps) {
  return (
    <div
      className={cn('circle', className)}
      style={merge<CSSProperties>(style, {
        width: size,
        height: size,
        borderRadius: size,
      })}
      {...restProps}
    >
      {children}
    </div>
  );
}

export default Circle;
