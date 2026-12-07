import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import './IGItem.css';

export interface IGItemProps extends HTMLAttributes<HTMLDivElement> {
  id?: string;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

function IGItem({ className, children, ...restProps }: IGItemProps) {
  return (
    <div className={cn('identical-grid-item', className)} {...restProps}>
      {children}
    </div>
  );
}

export default IGItem;
