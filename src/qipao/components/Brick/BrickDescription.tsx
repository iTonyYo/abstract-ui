import type { HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import PaddingBox from 'layouts/PaddingBox';

import './BrickDescription.css';

export interface BrickDescriptionProps extends HTMLAttributes<HTMLParagraphElement> {
  children?: ReactNode;
  className?: string;
}

function BrickDescription({
  children = '',
  className = '',
  ...restProps
}: BrickDescriptionProps) {
  return (
    <PaddingBox padding="0 18px">
      <p className={cn('brick-description', className)} {...restProps}>
        {children}
      </p>
    </PaddingBox>
  );
}

export default BrickDescription;
