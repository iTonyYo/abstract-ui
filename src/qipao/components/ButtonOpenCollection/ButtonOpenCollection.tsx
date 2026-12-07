import type { MouseEventHandler, ReactNode } from 'react';
import cn from 'classnames';

import Box from 'layouts/PaddingBox';

import SingleLineText from 'kits/SingleLineText';

import Logo from './Logo';
import UpdatedNotifer from './UpdatedNotifer';

import './ButtonOpenCollection.css';

export interface ButtonOpenCollectionProps {
  children?: ReactNode;
  onClick?: MouseEventHandler<HTMLDivElement>;
  onContextMenu?: MouseEventHandler<HTMLDivElement>;
  className?: string;
  showNotifer?: boolean;
  showLogo?: boolean;
}

const ButtonOpenCollection = ({
  children,
  onClick,
  onContextMenu,
  className,

  showNotifer = false,
  showLogo = false,
}: ButtonOpenCollectionProps) => (
  <div
    onClick={onClick}
    onContextMenu={onContextMenu}
    className={cn('border-box unselectable btn-open-collection', className)}
  >
    <Box
      padding={`
        0 ${showLogo ? '41px' : '10px'} 0 ${showNotifer ? '18px' : '10px'}
      `}
    >
      {showNotifer && <UpdatedNotifer />}
      <SingleLineText size="16px">{children}</SingleLineText>
      {showLogo && <Logo src="https://picsum.photos/25/25" to="#" />}
    </Box>
  </div>
);

export default ButtonOpenCollection;
