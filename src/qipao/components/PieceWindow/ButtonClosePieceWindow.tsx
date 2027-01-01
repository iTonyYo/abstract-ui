import type { MouseEventHandler } from 'react';

import Circle from 'kits/Circle';
import XyCenter from 'layouts/XyCenter';
import IconClose from 'components/SvgIcon/IconClose';

import './ButtonClosePieceWindow.css';

export interface ButtonClosePieceWindowProps {
  onClose?: MouseEventHandler<HTMLButtonElement>;
  ariaLabel?: string;
}

const ButtonClosePieceWindow = ({
  onClose,
  ariaLabel = '关闭窗口',
}: ButtonClosePieceWindowProps) => (
  <button
    type="button"
    className="btn-close-piece-window"
    aria-label={ariaLabel}
    onClick={onClose}
  >
    <XyCenter>
      <Circle size="14px">
        <XyCenter>
          <IconClose size="12px" />
        </XyCenter>
      </Circle>
    </XyCenter>
  </button>
);

export default ButtonClosePieceWindow;
