import type { ReactNode } from 'react';
import cn from 'classnames';

import SingleLineText from 'kits/SingleLineText';

import ButtonClosePieceWindow from './ButtonClosePieceWindow';

import './TitleBar.css';

export interface TitleBarProps {
  children?: ReactNode;
  onClose?: () => void;
  className?: string;
}

const TitleBar = ({
  children = '',
  onClose = () => {},
  className = '',
}: TitleBarProps) => (
  <div className={cn('title-bar', className)}>
    <SingleLineText size="12px" className="piece-name">
      {children}
    </SingleLineText>

    <ButtonClosePieceWindow onClose={onClose} />
  </div>
);

export default TitleBar;
