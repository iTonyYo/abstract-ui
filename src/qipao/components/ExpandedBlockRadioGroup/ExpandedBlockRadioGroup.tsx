import {
  Children,
  cloneElement,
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

export interface ExpandedBlockRadioGroupProps extends HTMLAttributes<HTMLDivElement> {
  selected?: string;
  children: ReactNode;
  className?: string;
}

const ExpandedBlockRadioGroup = ({
  selected,
  children,
  className = '',
  ...restProps
}: ExpandedBlockRadioGroupProps) => (
  <div className={cn('expanded-block-radio-group', className)} {...restProps}>
    {Children.map(children, (ele, idx) => {
      if (!isValidElement<ExpandedBlockRadioChoiceProps>(ele)) {
        return ele;
      }
      return [
        idx !== 0 && <YGutter key={`gutter_${idx}`} height="5px" />,
        cloneElement(ele as ReactElement<ExpandedBlockRadioChoiceProps>, {
          key: `_${idx}`,
          className: cn(ele.props.className, {
            active: selected === ele.props.value,
          }),
          onClick: (payload) => {
            if (isFunction(ele.props.onClick)) {
              ele.props.onClick(
                payload ?? {
                  e: undefined as unknown as MouseEvent<HTMLDivElement>,
                },
              );
            }
          },
        }),
      ];
    })}
  </div>
);

export default ExpandedBlockRadioGroup;
