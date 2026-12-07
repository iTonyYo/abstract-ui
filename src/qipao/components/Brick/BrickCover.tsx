import Image from 'kits/Image';

export interface BrickCoverProps {
  size?: string;
  src?: string;
}

function BrickCover({ size = '0', src = '' }: BrickCoverProps) {
  return (
    <div className="clearfix brick-cover">
      <Image
        src={src}
        size={size}
        style={{
          float: 'left',
        }}
      />
    </div>
  );
}

export default BrickCover;
