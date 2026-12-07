import {
  Children,
  cloneElement,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import cn from 'classnames';
import merge from 'deepmerge';

import type { DiyCellProps } from './DiyCell';
import isReactElement from './isReactElement';
import pickBy from './pickBy';

import './CongruentGrid.css';

export interface CongruentGridProps extends HTMLAttributes<HTMLDivElement> {
  /** 网格整体宽度 */
  width: string;
  /** 网格单元高度 */
  rowHeight: string;
  /** 网格单元宽度 */
  columnWidth: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}

function CongruentGrid({
  width,
  rowHeight,
  columnWidth,
  children,

  className,
  style = {},

  ...restProps
}: CongruentGridProps) {
  return (
    <div
      style={merge<CSSProperties>(style, {
        width,
      })}
      className={cn('congruent-grid', className)}
      {...restProps}
    >
      {Children.map(children, (ele, idx) =>
        !isReactElement<DiyCellProps>(ele, 'DiyCell') ? (
          <div
            key={`_${idx}`}
            style={{
              float: 'left',
              width: columnWidth,
              height: rowHeight,
            }}
          >
            {ele}
          </div>
        ) : (
          cloneElement(ele, {
            className: ele.props.className,
            style: merge<CSSProperties>(
              {
                float: 'left',
                width: columnWidth,
                height: rowHeight,
              },
              pickBy(
                ele.props.style as Record<string, unknown> | undefined,
                (key) => ['float', 'width', 'height'].indexOf(key) === -1,
              ) as CSSProperties,
            ),
          })
        ),
      )}
    </div>
  );
}

export default CongruentGrid;
