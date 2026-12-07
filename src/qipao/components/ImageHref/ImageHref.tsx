import type { AnchorHTMLAttributes } from 'react';
import cn from 'classnames';

import Image from 'kits/Image';
import CleanHref from 'components/CleanHref';
import parse2dSizeProp from 'utilities/parse2dSizeProp';

export interface ImageHrefProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  to?: string;
  src?: string;
  size?: string;
  alt?: string;
  className?: string;
}

const ImageHref = ({
  to = '',
  src = '',
  size = 'auto',
  alt = '示例',
  className = '',
  ...restProps
}: ImageHrefProps) => {
  const { width, height } = parse2dSizeProp({
    size,
    placeholder: { width: 'auto', height: 'auto' },
  });

  return (
    <CleanHref
      className={cn('clearfix', className)}
      to={to}
      style={{ width, height }}
      {...restProps}
    >
      <Image
        size={`${width} ${height}`}
        src={src}
        alt={alt}
        style={{ float: 'left' }}
      />
    </CleanHref>
  );
};

export default ImageHref;
