import type { HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import './OptionCaption.css';

export interface OptionCaptionProps extends HTMLAttributes<HTMLDivElement> {
  label: ReactNode;
  description?: ReactNode;
  className?: string;
}

/**
 * 原子元素组件：主标题 + 副说明双行选项内容（纯文案结构，不含交互态与背景）。
 */
function OptionCaption({
  label,
  description,
  className = '',
  ...restProps
}: OptionCaptionProps) {
  return (
    <div className={cn('option-caption', className)} {...restProps}>
      <span className="option-caption-label">{label}</span>
      {description ? (
        <span className="option-caption-desc">{description}</span>
      ) : null}
    </div>
  );
}

export default OptionCaption;
