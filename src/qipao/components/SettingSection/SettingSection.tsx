import type { HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import FieldLabel from 'components/FieldLabel';
import YGutter from 'layouts/YGutter';

import './SettingSection.css';

export interface SettingSectionProps extends HTMLAttributes<HTMLElement> {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * 原子组合容器：通用设置项分区（标题 + 可选说明 + 控件槽），不含具体业务语义。
 */
function SettingSection({
  label,
  hint,
  children,
  className = '',
  ...restProps
}: SettingSectionProps) {
  return (
    <section className={cn('setting-section', className)} {...restProps}>
      <FieldLabel>{label}</FieldLabel>
      {hint ? (
        <>
          <YGutter height="4px" />
          <p className="setting-section-hint">{hint}</p>
        </>
      ) : null}
      <YGutter height="8px" />
      {children}
    </section>
  );
}

export default SettingSection;
