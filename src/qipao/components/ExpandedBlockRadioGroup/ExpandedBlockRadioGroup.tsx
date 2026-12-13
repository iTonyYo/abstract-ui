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
    >
      {Children.map(children, (ele, idx) => {
        if (!isValidElement<ExpandedBlockRadioChoiceProps>(ele)) {
          return ele;
        }
        const choice = ele as ReactElement<ExpandedBlockRadioChoiceProps>;
        const isSelected = selected === choice.props.value;
        const cloned = cloneElement(choice, {
          'aria-checked': isSelected,
          className: cn(choice.props.className, {
            active: isSelected,
          }),
          onClick: (payload) => {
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
      })}
    </div>
  );
};

export default ExpandedBlockRadioGroup;
