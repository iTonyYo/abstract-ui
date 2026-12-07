import cn from 'classnames';

import merge from 'utilities/merge';
import parse2dSizeProp from 'utilities/parse2dSizeProp';

const Image = ({
  className = '',
  src,
  alt = '',
  style = {},
  size = 'auto',
  ...restProps
}) => (
  <img
    src={src}
    alt={alt}
    className={cn('img', className)}
    style={merge(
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
