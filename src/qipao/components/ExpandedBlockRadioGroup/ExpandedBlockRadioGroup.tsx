import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import cn from 'classnames';
import isFunction from 'is-fn';

import type { ExpandedBlockRadioChoiceProps } from 'components/ExpandedBlockRadioChoice';
import YGutter from 'layouts/YGutter';
import './ExpandedBlockRadioGroup.css';

export interface ExpandedBlockRadioGroupProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'onChange'
> {
  selected?: string;
  gap?: string;
  /** 可选多列网格排布（大于 1 时以等宽 CSS Grid 排布，窄屏自动回落单列） */
  columns?: number;
  onChange?: (value: string) => void;
  children: ReactNode;
  className?: string;
}

const ExpandedBlockRadioGroup = ({
  selected,
  gap = '5px',
  columns = 1,
  onChange,
  children,
  className = '',
  style,
  role = 'radiogroup',
  onKeyDown: callerOnKeyDown,
  ...restProps
}: ExpandedBlockRadioGroupProps) => {
  const isGrid = columns > 1;
  const gridStyle: CSSProperties | undefined = isGrid
    ? ({
        ...style,
        '--radio-columns': String(columns),
        '--radio-gap': gap,
      } as CSSProperties)
    : style;

  return (
    <div
      role={role}
      className={cn(
        'expanded-block-radio-group',
        { 'expanded-block-radio-group-grid': isGrid },
        className,
      )}
      style={gridStyle}
      {...restProps}
      onKeyDown={(e) => {
        callerOnKeyDown?.(e);
        if (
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
          !rawTarget.closest('[role="radio"]') &&
          rawTarget.closest('input, textarea, select, [contenteditable="true"]')
        ) {
          return;
        }
        const items = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not([aria-disabled="true"])'),
        );
        if (items.length === 0) return;
        const curIdx = items.indexOf(document.activeElement as HTMLElement);
        const isRtl =
          typeof window !== 'undefined' &&
          window.getComputedStyle(e.currentTarget).direction === 'rtl';
        const stepFwd = (idx: number) => (idx < 0 ? 0 : (idx + 1) % items.length);
        const stepBack = (idx: number) => (idx <= 0 ? items.length - 1 : idx - 1);
        let nextIdx = -1;
        if (e.key === 'ArrowRight') nextIdx = isRtl ? stepBack(curIdx) : stepFwd(curIdx);
        else if (e.key === 'ArrowLeft') nextIdx = isRtl ? stepFwd(curIdx) : stepBack(curIdx);
        else if (e.key === 'ArrowDown') nextIdx = stepFwd(curIdx);
        else if (e.key === 'ArrowUp') nextIdx = stepBack(curIdx);
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = items.length - 1;
        if (nextIdx < 0) return;
        e.preventDefault();
        const target = items[nextIdx]!;
        target.focus();
        const val = target.getAttribute('data-value');
        if (val !== null && isFunction(onChange)) onChange(val);
      }}
    >
      {(() => {
        const childArr = Children.toArray(children);
        const validChoices = childArr.filter((ele) =>
          isValidElement<ExpandedBlockRadioChoiceProps>(ele),
        ) as Array<ReactElement<ExpandedBlockRadioChoiceProps>>;
        const isChoiceDisabled = (c: ReactElement<ExpandedBlockRadioChoiceProps>) =>
          c.props['aria-disabled'] === true || c.props['aria-disabled'] === 'true';
        const enabledChoices = validChoices.filter((c) => !isChoiceDisabled(c));
        const hasEnabledMatch = enabledChoices.some((c) => c.props.value === selected);
        const firstEnabledChoice = enabledChoices[0];
        return childArr.map((ele, idx) => {
        if (!isValidElement<ExpandedBlockRadioChoiceProps>(ele)) {
          return ele;
        }
        const choice = ele as ReactElement<ExpandedBlockRadioChoiceProps>;
        const disabled = isChoiceDisabled(choice);
        const isSelected = selected === choice.props.value;
        const isFirstEnabled = choice === firstEnabledChoice;
        const cloned = cloneElement(choice, {
          'aria-checked': isSelected,
          tabIndex: disabled ? -1 : isSelected || (!hasEnabledMatch && isFirstEnabled) ? 0 : -1,
          className: cn(choice.props.className, {
            active: isSelected,
          }),
          onClick: disabled
            ? undefined
            : (payload) => {
                if (isFunction(choice.props.onClick)) {
                  choice.props.onClick(
                    payload ?? {
                      e: undefined as unknown as MouseEvent<HTMLDivElement>,
                    },
                  );
                }
                if (isFunction(onChange)) {
                  onChange(choice.props.value);
                }
              },
        });

        if (isGrid) {
          return (
            <Fragment key={choice.props.value || `_${idx}`}>{cloned}</Fragment>
          );
        }

        return (
          <Fragment key={choice.props.value || `_${idx}`}>
            {idx !== 0 && <YGutter height={gap} />}
            {cloned}
          </Fragment>
        );
      });
      })()}
    </div>
  );
};

export default ExpandedBlockRadioGroup;
