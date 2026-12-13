import type { HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import './FieldLabel.css';

export interface FieldLabelProps extends HTMLAttributes<HTMLSpanElement> {
  children: ReactNode;
  className?: string;
}

/**
 * 原子元素组件：表单/设置分组次级标题文本（不含外部间距声明）。
 */
function FieldLabel({
  children,
  className = '',
  ...restProps
}: FieldLabelProps) {
  return (
    <span className={cn('field-label', className)} {...restProps}>
      {children}
    </span>
  );
}

export default FieldLabel;
