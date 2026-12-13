import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  type HTMLAttributes,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import cn from 'classnames';
import isFunction from 'is-fn';

import type { ExpandedBlockRadioChoiceProps } from 'components/ExpandedBlockRadioChoice';
import YGutter from 'layouts/YGutter';

export interface ExpandedBlockRadioGroupProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'onChange'
> {
  selected?: string;
  gap?: string;
  onChange?: (value: string) => void;
  children: ReactNode;
  className?: string;
}

const ExpandedBlockRadioGroup = ({
  selected,
  gap = '5px',
  onChange,
  children,
  className = '',
  role = 'radiogroup',
  ...restProps
}: ExpandedBlockRadioGroupProps) => (
  <div
    role={role}
    className={cn('expanded-block-radio-group', className)}
    {...restProps}
  >
    {Children.map(children, (ele, idx) => {
      if (!isValidElement<ExpandedBlockRadioChoiceProps>(ele)) {
        return ele;
      }
      const choice = ele as ReactElement<ExpandedBlockRadioChoiceProps>;
      const isSelected = selected === choice.props.value;

      return (
        <Fragment key={choice.props.value || `_${idx}`}>
          {idx !== 0 && <YGutter height={gap} />}
          {cloneElement(choice, {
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
          })}
        </Fragment>
      );
    })}
  </div>
);

export default ExpandedBlockRadioGroup;
