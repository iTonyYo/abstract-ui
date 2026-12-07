import type { MouseEventHandler } from 'react';

import Circle from 'kits/Circle';
import XyCenter from 'layouts/XyCenter';
import IconClose from 'components/SvgIcon/IconClose';

import './ButtonClosePieceWindow.css';

export interface ButtonClosePieceWindowProps {
  onClose?: MouseEventHandler<HTMLDivElement>;
}

const ButtonClosePieceWindow = ({ onClose }: ButtonClosePieceWindowProps) => (
  <div className="btn-close-piece-window" onClick={onClose}>
    <XyCenter>
      <Circle size="14px">
        <XyCenter>
          <IconClose size="12px" />
        </XyCenter>
      </Circle>
    </XyCenter>
  </div>
);

export default ButtonClosePieceWindow;
