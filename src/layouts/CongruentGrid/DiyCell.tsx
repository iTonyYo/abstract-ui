import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';

export interface DiyCellProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

function DiyCell({ className, children, ...restProps }: DiyCellProps) {
  return (
    <div className={className} {...restProps}>
      {children}
    </div>
  );
}

DiyCell.displayName = 'DiyCell';

export default DiyCell;
