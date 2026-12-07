import type { CSSProperties, HTMLAttributes } from 'react';
import cn from 'classnames';
import merge from 'deepmerge';

import isEmpty from 'utilities/isEmpty';

export interface SvgIconProps extends HTMLAttributes<HTMLElement> {
  src: string;
  size?: string;
  className?: string;
  style?: CSSProperties;
}

interface SvgSizeStyle {
  width: string;
  height: string;
  backgroundSize: string;
}

const SvgIcon = ({
  size = '24px',
  src,
  className = '',
  style = {},
  ...restProps
}: SvgIconProps) => (
  <i
    className={cn('icon svg-icon', className)}
    style={merge.all<CSSProperties>([
      {
        display: 'block',
        backgroundImage: `url("${src}")`,
        backgroundPosition: 'center center',
        backgroundRepeat: 'no-repeat',
      },
      parse2dSizeProp({
        size,
        placeholder: {
          width: '24px',
          height: '24px',
          backgroundSize: '24px',
        },
      }),
      style,
    ])}
    {...restProps}
  />
);

function parse2dSizeProp({
  size,
  placeholder,
}: {
  size: string;
  placeholder: SvgSizeStyle;
}): SvgSizeStyle {
  const $size = size.trim().split(' ');

  if ($size.length === 1 && isEmpty($size[0])) return placeholder;

  return $size.length === 1
    ? { width: $size[0], height: $size[0], backgroundSize: $size[0] }
    : {
        width: $size[0],
        height: $size[1],
        backgroundSize: `${$size[0]} ${$size[1]}`,
      };
}

export default SvgIcon;
