import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';
import merge from 'deepmerge';

export interface SingleLineTextProps extends HTMLAttributes<HTMLDivElement> {
  size: string;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

function SingleLineText({
  size,
  children,
  className = '',
  style = {},
  ...restProps
}: SingleLineTextProps) {
  return (
    <div
      className={cn('text-block single-line-text', className)}
      style={merge<CSSProperties>(
        {
          fontSize: size,
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
        },
        style,
      )}
      {...restProps}
    >
      {children}
    </div>
  );
}

export default SingleLineText;
