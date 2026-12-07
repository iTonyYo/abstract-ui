import type { CSSProperties, ImgHTMLAttributes } from 'react';
import cn from 'classnames';

import merge from 'utilities/merge';
import parse2dSizeProp from 'utilities/parse2dSizeProp';

export interface ImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  alt?: string;
  size?: string;
  className?: string;
  style?: CSSProperties;
}

const Image = ({
  className = '',
  src,
  alt = '',
  style = {},
  size = 'auto',
  ...restProps
}: ImageProps) => (
  <img
    src={src}
    alt={alt}
    className={cn('img', className)}
    style={merge<CSSProperties>(
      parse2dSizeProp({
        size,
        placeholder: { width: 'auto', height: 'auto' },
      }),
      style,
    )}
    {...restProps}
  />
);

export default Image;
