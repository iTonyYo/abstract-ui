import {
  useEffect,
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import cn from 'classnames';

import './Measure.css';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface MeasureResult {
  clientWidth: number;
  clientHeight: number;
}

export interface MeasureProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
  onMeasure?: (size: MeasureResult) => void;
  className?: string;
}

/**
 * 原子布局组件：基于原生 ResizeObserver 监测子元素真实渲染尺寸并在变化时上报。
 */
function Measure({
  children,
  onMeasure,
  className,
  ...restProps
}: MeasureProps) {
  const measurerRef = useRef<HTMLDivElement>(null);
  const onMeasureRef = useRef(onMeasure);
  const lastSizeRef = useRef<{ width: number; height: number }>({
    width: -1,
    height: -1,
  });

  useEffect(() => {
    onMeasureRef.current = onMeasure;
  }, [onMeasure]);

  useIsomorphicLayoutEffect(() => {
    const el = measurerRef.current;
    if (!el) {
      return () => {};
    }

    const report = () => {
      const { clientWidth, clientHeight } = el;
      if (
        lastSizeRef.current.width === clientWidth &&
        lastSizeRef.current.height === clientHeight
      ) {
        return;
      }
      lastSizeRef.current = { width: clientWidth, height: clientHeight };
      onMeasureRef.current?.({ clientWidth, clientHeight });
    };

    report();

    if (typeof ResizeObserver === 'undefined') {
      return () => {};
    }

    const observer = new ResizeObserver(() => {
      report();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div ref={measurerRef} className={cn('measure', className)} {...restProps}>
      {children}
    </div>
  );
}

export default Measure;
