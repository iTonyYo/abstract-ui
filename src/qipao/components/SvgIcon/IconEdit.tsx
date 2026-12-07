import SvgEdit24Px from './create-24px.svg';
import SvgIcon, { type SvgIconProps } from './SvgIcon';

export interface IconEditProps extends Omit<SvgIconProps, 'src'> {
  size?: string;
}

const IconEdit = ({ size = '24px', ...restProps }: IconEditProps) => (
  <SvgIcon size={size} src={SvgEdit24Px} className="icon-edit" {...restProps} />
);

export default IconEdit;
