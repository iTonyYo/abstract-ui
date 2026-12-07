import type { AnchorHTMLAttributes, CSSProperties, ReactNode } from 'react';
import cn from 'classnames';

import merge from 'utilities/merge';
import parse2dSizeProp from 'utilities/parse2dSizeProp';

import './CleanHref.css';

export interface CleanHrefProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  to?: string;
  size?: string;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

/**
 * 无下划线的链接盒子
 *
 * 允许的内容,
 * - 文字
 * - 图片
 * - 组件的组合
 * - ...
 * 所有可见的内容（Transparent），包含流内容（不包括交互式内容）或文字内容（phrasing content）
 *
 * 若放的是文字，文字无下划线
 */
function CleanHref({
  to = '',
  size = 'auto',
  children,
  className = '',
  style = {},
  ...restProps
}: CleanHrefProps) {
  return (
    <a
      className={cn('clean-href', className)}
      href={to}
      style={merge<CSSProperties>(
        parse2dSizeProp({
          size,
          placeholder: { width: 'auto', height: 'auto' },
        }),
        style,
      )}
      {...restProps}
    >
      {children}
    </a>
  );
}

export default CleanHref;
