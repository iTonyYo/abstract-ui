import { useRef, useEffect, type HTMLAttributes, type ReactNode } from 'react';
import cn from 'classnames';

import './Measure.css';

export interface MeasureResult {
  clientHeight: number;
}

export interface MeasureProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
  onMeasure?: (size: MeasureResult) => void;
  className?: string;
}

// 待办: 检测宽、高 2 者
// 待办: 支持仅检测宽度或高度
function Measure({
  children,
  onMeasure = () => {},
  className,
  ...restProps
}: MeasureProps) {
  const measurerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (measurerRef.current) {
      onMeasure({ clientHeight: measurerRef.current.clientHeight });
    }
  });

  return (
    <div ref={measurerRef} className={cn('measure', className)} {...restProps}>
      {children}
    </div>
  );
}

export default Measure;
