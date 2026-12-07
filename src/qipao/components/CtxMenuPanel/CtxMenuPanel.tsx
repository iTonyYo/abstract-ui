import type { HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import ElasticHeightPanel from 'components/ElasticHeightPanel';

import CongruentGrid from 'layouts/CongruentGrid';

import './CtxMenuPanel.css';

export interface CtxMenuPanelProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  className?: string;
}

const CtxMenuPanel = ({
  children,
  className = '',
  ...restProps
}: CtxMenuPanelProps) => (
  <ElasticHeightPanel
    size="244px 384px"
    className={cn('ctx-menu-panel', className)}
    {...restProps}
  >
    <div
      style={{
        display: 'inline-block',
        boxSizing: 'border-box',

        padding: '15px',
      }}
    >
      <CongruentGrid
        width="210px"
        rowHeight="112px"
        columnWidth="70px"
        style={{ backgroundColor: '#2D2F2F' }}
      >
        {children}
      </CongruentGrid>
    </div>
  </ElasticHeightPanel>
);

export default CtxMenuPanel;
