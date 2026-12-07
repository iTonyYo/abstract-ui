import type { HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import './TiledPanel.css';

export interface TiledPanelProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
  className?: string;
}

const TiledPanel = ({ children, className = '', ...rest }: TiledPanelProps) => (
  <div className={cn('tiled-panel', className)} {...rest}>
    {children}
  </div>
);

export default TiledPanel;
