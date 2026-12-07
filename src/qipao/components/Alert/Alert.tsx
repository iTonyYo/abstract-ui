import type { HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';

import Box from 'layouts/PaddingBox';

import SingleLineText from 'kits/SingleLineText';

import './Alert.css';

export interface AlertProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  padding?: string | number;
  className?: string;
}

const Alert = ({
  children,
  padding = '16px 16px',
  className = '',
  ...restProps
}: AlertProps) => (
  <div className={cn('alert', className)} {...restProps}>
    <Box padding={padding}>
      <SingleLineText size="16px">{children}</SingleLineText>
    </Box>
  </div>
);

export default Alert;
