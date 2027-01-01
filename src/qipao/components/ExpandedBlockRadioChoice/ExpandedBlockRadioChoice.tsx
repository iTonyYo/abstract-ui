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
}: ExpandedBlockRadioChoiceProps) => {
  const isDisabled = restProps['aria-disabled'] === true || restProps['aria-disabled'] === 'true';
  return (
    <div
      data-value={value}
      role={role}
      className={cn(
        'expanded-block-radio-choice',
        { 'align-start': align === 'start' },
        className,
      )}
      {...restProps}
      tabIndex={isDisabled ? -1 : tabIndex}
      onClick={!isDisabled && onClick ? (e) => onClick({ e }) : undefined}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (
          isDisabled ||
          e.defaultPrevented ||
          e.metaKey ||
          e.ctrlKey ||
          e.altKey ||
          e.nativeEvent.isComposing ||
          e.keyCode === 229
        ) {
          return;
        }
        const rawTarget = e.target as HTMLElement | null;
        if (
          rawTarget &&
          rawTarget !== e.currentTarget &&
          rawTarget.closest('input, textarea, select, [contenteditable="true"]')
        ) {
          return;
        }
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick({ e });
        }
      }}
    >
      {align === 'start' ? children : <InlineXyCenter>{children}</InlineXyCenter>}
    </div>
  );
};

export default ExpandedBlockRadioChoice;
