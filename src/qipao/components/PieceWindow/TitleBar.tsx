import type { ReactNode } from 'react';
import cn from 'classnames';

import SingleLineText from 'kits/SingleLineText';

import ButtonClosePieceWindow from './ButtonClosePieceWindow';

import './TitleBar.css';

export interface TitleBarProps {
  children?: ReactNode;
  draggable?: boolean;
  onClose?: () => void;
  className?: string;
}

const TitleBar = ({
  children = '',
  draggable = true,
  onClose = () => {},
  className = '',
}: TitleBarProps) => (
  <div className={cn('title-bar', { 'is-draggable': draggable }, className)}>
    <SingleLineText size="12px" className="piece-name">
      {children}
    </SingleLineText>

    <ButtonClosePieceWindow onClose={onClose} />
  </div>
);

export default TitleBar;
