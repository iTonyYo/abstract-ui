import {
  Children,
  cloneElement,
  isValidElement,
  type CSSProperties,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from 'react';
import { isEqual, merge } from 'lodash-es';
import cn from 'classnames';

export interface IdenticalGridProps extends HTMLAttributes<HTMLDivElement> {
  id?: string;
  style?: CSSProperties;
  className?: string;
  children?: ReactNode;
  /** 网格区域宽度 */
  width: number;
  /** 列数 */
  columnCount: number;
  /** 网格间隙 */
  gap: number;
}

function IdenticalGrid({
  style = {},
  className = '',

  children,

  width,
  columnCount,
  gap,

  ...restProps
}: IdenticalGridProps) {
  const gapsWidth = (columnCount - 1) * gap;
  const size = (width - gapsWidth) / columnCount;

  return (
    <div
      className={cn('clearfix identical-grid', className)}
      style={merge<CSSProperties, CSSProperties, CSSProperties>({}, style, {
        width,
      })}
      {...restProps}
    >
      {Children.map(children, (ele, idx) => {
        if (!isValidElement<{ style?: CSSProperties }>(ele)) {
          return ele;
        }
        return cloneElement(ele as ReactElement<{ style?: CSSProperties }>, {
          key: `_${idx}`,
          style: merge<
            CSSProperties,
            CSSProperties | undefined,
            CSSProperties,
            CSSProperties
          >(
            {},
            ele.props.style,
            {
              float: 'left',
              width: `${size}px`,
              height: `${size}px`,
            },
            {
              marginRight: isEqual((idx + 1) % columnCount, 0) ? 0 : `${gap}px`,
              marginTop: idx + 1 > columnCount ? `${gap}px` : 0,
            },
          ),
        });
      })}
    </div>
  );
}

export default IdenticalGrid;
