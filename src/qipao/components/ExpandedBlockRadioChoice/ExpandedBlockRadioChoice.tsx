import type {
  CSSProperties,
  HTMLAttributes,
  MouseEvent,
  ReactNode,
} from 'react';
import cn from 'classnames';

import InlineXyCenter from 'layouts/InlineXyCenter';

import './ExpandedBlockRadioChoice.css';

export interface ExpandedBlockRadioChoiceClickPayload {
  e: MouseEvent<HTMLDivElement>;
}

export interface ExpandedBlockRadioChoiceProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'onClick'
> {
  value: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  onClick?: (payload?: ExpandedBlockRadioChoiceClickPayload) => void;
}

const ExpandedBlockRadioChoice = ({
  value: _value,
  children,
  className = '',
  onClick,
  ...restProps
}: ExpandedBlockRadioChoiceProps) => (
  <div
    className={cn('expanded-block-radio-choice', className)}
    onClick={onClick ? (e) => onClick({ e }) : undefined}
    {...restProps}
  >
    <InlineXyCenter>{children}</InlineXyCenter>
  </div>
);

export default ExpandedBlockRadioChoice;
