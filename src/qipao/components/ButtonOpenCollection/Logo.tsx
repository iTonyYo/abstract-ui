import ImageHref from 'components/ImageHref';

export interface LogoProps {
  to: string;
  src: string;
}

const Logo = ({ to, src }: LogoProps) => (
  <ImageHref src={src} to={to} size="25px" className="y-center clcn-logo" />
);

export default Logo;
