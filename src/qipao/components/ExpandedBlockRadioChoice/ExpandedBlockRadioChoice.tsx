import type {
  CSSProperties,
  HTMLAttributes,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
} from 'react';
import cn from 'classnames';

import InlineXyCenter from 'layouts/InlineXyCenter';

import './ExpandedBlockRadioChoice.css';

export interface ExpandedBlockRadioChoiceClickPayload {
  e: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>;
}

export interface ExpandedBlockRadioChoiceProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'onClick'
> {
  value: string;
  align?: 'center' | 'start';
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  onClick?: (payload?: ExpandedBlockRadioChoiceClickPayload) => void;
}

const ExpandedBlockRadioChoice = ({
  value,
  align = 'center',
  children,
  className = '',
  onClick,
  onKeyDown,
  role = 'radio',
  tabIndex = 0,
  ...restProps
}: ExpandedBlockRadioChoiceProps) => (
  <div
    data-value={value}
    role={role}
    tabIndex={tabIndex}
    className={cn(
      'expanded-block-radio-choice',
      { 'align-start': align === 'start' },
      className,
    )}
    onClick={onClick ? (e) => onClick({ e }) : undefined}
    onKeyDown={(e) => {
      onKeyDown?.(e);
      if (onClick && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        onClick({ e });
      }
    }}
    {...restProps}
  >
    {align === 'start' ? children : <InlineXyCenter>{children}</InlineXyCenter>}
  </div>
);

export default ExpandedBlockRadioChoice;
