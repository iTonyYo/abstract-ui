import type { HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import './Kbd.css';

export interface KbdProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
  className?: string;
}

/**
 * 原子基础件：键盘按键帽展示元素（不含外部间距与定位）。
 */
function Kbd({ children, className = '', ...restProps }: KbdProps) {
  return (
    <kbd className={cn('kit-kbd', className)} {...restProps}>
      {children}
    </kbd>
  );
}

export default Kbd;
