import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';
import merge from 'deepmerge';

export interface ShrinkPanelProps extends HTMLAttributes<HTMLDivElement> {
  radius?: string;
  padding?: string;
  bgColor?: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}

const ShrinkPanel = ({
  radius = '0px',
  padding = '0px',
  bgColor = 'transparent',

  children,

  className = '',
  style = {},

  ...restProps
}: ShrinkPanelProps) => (
  <div
    className={cn('shrink-panel', className)}
    style={merge<CSSProperties>(
      {
        display: 'inline-block',
        boxSizing: 'border-box',

        padding,
        borderRadius: radius,
        backgroundColor: bgColor,
      },
      style,
    )}
    {...restProps}
  >
    {children}
  </div>
);

export default ShrinkPanel;
