import SvgPublic24Px from './public-24px.svg';
import SvgIcon, { type SvgIconProps } from './SvgIcon';

export interface IconPublicProps extends Omit<SvgIconProps, 'src'> {
  size?: string;
}

const IconPublic = ({ size = '24px', ...restProps }: IconPublicProps) => (
  <SvgIcon
    size={size}
    src={SvgPublic24Px}
    className="icon-public"
    {...restProps}
  />
);

export default IconPublic;
