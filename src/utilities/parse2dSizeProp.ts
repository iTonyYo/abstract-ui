import isEmpty from './isEmpty.ts';

export interface Size2D {
  width: string;
  height: string;
}

export interface Parse2dSizePropOptions {
  size: string;
  placeholder: Size2D;
}

function parse2dSizeProp({
  size,
  placeholder,
}: Parse2dSizePropOptions): Size2D {
  const $size = size.trim().split(' ');

  if ($size.length === 1 && isEmpty($size[0])) return placeholder;

  return $size.length === 1
    ? { width: $size[0], height: $size[0] }
    : { width: $size[0], height: $size[1] };
}

export default parse2dSizeProp;
