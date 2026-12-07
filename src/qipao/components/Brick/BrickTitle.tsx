import type { HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import PaddingBox from 'layouts/PaddingBox';

import './BrickTitle.css';

export interface BrickTitleProps extends HTMLAttributes<HTMLHeadingElement> {
  children?: ReactNode;
  className?: string;
}

function BrickTitle({
  children,
  className = '',
  ...restProps
}: BrickTitleProps) {
  return (
    <PaddingBox padding="0 18px">
      <h3 className={cn('brick-title', className)} {...restProps}>
        {children}
      </h3>
    </PaddingBox>
  );
}

export default BrickTitle;
