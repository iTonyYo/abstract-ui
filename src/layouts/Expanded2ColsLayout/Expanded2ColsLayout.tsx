import { Children, type HTMLAttributes, type ReactNode } from 'react';
import cn from 'classnames';

export interface Expanded2ColsLayoutProps extends HTMLAttributes<HTMLDivElement> {
  /** 左列分割比例（0~1） */
  split?: number;
  children?: ReactNode;
  className?: string;
}

const Expanded2ColsLayout = ({
  split = 0.5,
  children,
  className = '',
  ...restProps
}: Expanded2ColsLayoutProps) => {
  const [leftChild = null, rightChild = null] = Children.toArray(children);

  return (
    <div
      className={cn('clearfix expanded-two-cols-layout', className)}
      {...restProps}
    >
      <div
        className="left"
        style={{
          width: `${split * 100}%`,
        }}
      >
        {leftChild}
      </div>

      <div
        className="right"
        style={{
          width: `${(1 - split) * 100}%`,
        }}
      >
        {rightChild}
      </div>
    </div>
  );
};

export default Expanded2ColsLayout;
