import type { HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import './XyCenter.css';

export interface XyCenterProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
  className?: string;
}

function XyCenter({ children, className = '', ...restProps }: XyCenterProps) {
  return (
    <div className={cn('xy-center', className)} {...restProps}>
      {children}
    </div>
  );
}

export default XyCenter;
