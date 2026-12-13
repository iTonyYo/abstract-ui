import { Fragment, type HTMLAttributes } from 'react';
import cn from 'classnames';

import Kbd from 'kits/Kbd';

import './ShortcutHintBar.css';

export interface ShortcutHintItem {
  keys: readonly string[];
  label: string;
}

export interface ShortcutHintBarProps extends HTMLAttributes<HTMLDivElement> {
  items: readonly ShortcutHintItem[];
  className?: string;
}

/**
 * 原子元素组件：快捷键提示栏（仅由 <Kbd /> 与说明文字组合而成，不绑定键盘事件）。
 */
function ShortcutHintBar({
  items,
  className = '',
  ...restProps
}: ShortcutHintBarProps) {
  return (
    <div className={cn('shortcut-hint-bar', className)} {...restProps}>
      {items.map((item) => (
        <span
          className="shortcut-hint-item"
          key={`${item.keys.join('+')}-${item.label}`}
        >
          {item.keys.map((keyLabel, idx) => (
            <Fragment key={`${keyLabel}-${idx}`}>
              {idx > 0 ? <span className="shortcut-hint-sep">+</span> : null}
              <Kbd>{keyLabel}</Kbd>
            </Fragment>
          ))}
          <span>{item.label}</span>
        </span>
      ))}
    </div>
  );
}

export default ShortcutHintBar;
