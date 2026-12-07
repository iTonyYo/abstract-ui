import cn from 'classnames';

function YGutter({ height, className = '', style = {}, ...restProps }) {
  return (
    <div
      className={cn('y-gutter', className)}
      style={{
        ...style,
        height,
      }}
      {...restProps}
    />
  );
}

export default YGutter;
