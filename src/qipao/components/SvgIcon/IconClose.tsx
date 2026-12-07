import SvgClose24Px from './close-24px.svg';
import SvgIcon, { type SvgIconProps } from './SvgIcon';

export interface IconCloseProps extends Omit<SvgIconProps, 'src'> {
  size?: string;
}

const IconClose = ({ size = '24px', ...restProps }: IconCloseProps) => (
  <SvgIcon
    size={size}
    src={SvgClose24Px}
    className="icon-close"
    {...restProps}
  />
);

export default IconClose;
