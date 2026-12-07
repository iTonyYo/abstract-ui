import {
  Children,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import merge from 'deepmerge';
import cn from 'classnames';

import './Stack.css';

export interface StackProps extends HTMLAttributes<HTMLDivElement> {
  size?: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}

function Stack({
  size = '100%',
  children,
  className = '',
  style = {},
  ...restProps
}: StackProps) {
  const $size = size.trim().split(' ');

  return (
    <div
      className={cn('stack', className)}
      style={merge<CSSProperties>(
        style,
        $size.length === 1
          ? { width: $size[0], height: $size[0] }
          : { width: $size[0], height: $size[1] },
      )}
      {...restProps}
    >
      {Children.map(children, (ele, idx) => (
        <div
          className={`layer layer-${idx}`}
          style={{ zIndex: idx }}
          key={`_${idx}`}
        >
          {ele}
        </div>
      ))}
    </div>
  );
}

export default Stack;
