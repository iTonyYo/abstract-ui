import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import cn from 'classnames';
import './ResponsiveTrack.css';

export interface ResponsiveTrackProps extends HTMLAttributes<HTMLDivElement> {
  /** 结构轨道左右视觉留白（px） */
  insetX: number;
  /** 内容道宽度（px）；不传时默认 100% 撑满留白内侧 */
  contentWidth?: number;
  children?: ReactNode;
  className?: string;
  laneClassName?: string;
  style?: CSSProperties;
}

function ResponsiveTrack({
  insetX,
  contentWidth,
  children,
  className = '',
  laneClassName = '',
  style,
  ...restProps
}: ResponsiveTrackProps) {
  const trackStyle = {
    ...style,
    '--track-inset-x': `${insetX}px`,
  } as CSSProperties;

  const laneStyle: CSSProperties =
    typeof contentWidth === 'number' && contentWidth > 0
      ? { width: `${contentWidth}px` }
      : { width: '100%' };

  return (
    <div
      className={cn('responsive-track', className)}
      style={trackStyle}
      {...restProps}
    >
      <div
        className={cn('responsive-track-lane', laneClassName)}
        style={laneStyle}
      >
        {children}
      </div>
    </div>
  );
}

export default ResponsiveTrack;
