import type { CSSProperties, HTMLAttributes } from 'react';
import cn from 'classnames';

export interface YGutterProps extends HTMLAttributes<HTMLDivElement> {
  height: string | number;
  className?: string;
  style?: CSSProperties;
}

function YGutter({
  height,
  className = '',
  style = {},
  ...restProps
}: YGutterProps) {
  return (
    <div
      className={cn('y-gutter', className)}
      style={{
        ...style,
        height,
      }}
      {...restProps}
    />
  );
}

export default YGutter;
