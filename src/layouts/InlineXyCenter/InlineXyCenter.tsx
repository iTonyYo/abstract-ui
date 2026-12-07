import type { HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import TiledPanel from 'components/TiledPanel';

export interface InlineXyCenterProps extends HTMLAttributes<HTMLDivElement> {
  className?: string;
  children: ReactNode;
}

// 将内联元素居中在平铺面板中
const InlineXyCenter = ({
  className,
  children,
  ...restProps
}: InlineXyCenterProps) => (
  <TiledPanel className={cn('tbl', className)} {...restProps}>
    <div className="tbl-cell">{children}</div>
  </TiledPanel>
);

export default InlineXyCenter;
