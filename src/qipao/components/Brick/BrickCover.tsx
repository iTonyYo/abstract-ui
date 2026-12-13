import Image from 'kits/Image';
import './BrickCover.css';

export interface BrickCoverProps {
  size?: string;
  src?: string;
}

function BrickCover({ size = '0', src = '' }: BrickCoverProps) {
  return (
    <div className="clearfix brick-cover">
      <Image src={src} size={size} className="brick-cover-image" />
    </div>
  );
}

export default BrickCover;
