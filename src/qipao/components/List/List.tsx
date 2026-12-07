import {
  useState,
  useRef,
  useLayoutEffect,
  type CSSProperties,
  type Dispatch,
  type HTMLAttributes,
  type ReactNode,
  type SetStateAction,
} from 'react';
import cn from 'classnames';
import SimpleBar from 'simplebar-react';
import 'simplebar-react/dist/simplebar.min.css';

import times from 'utilities/times';
import isEqual from 'utilities/isEqual';

import './List.css';

export interface ListRowRenderArgs<T> {
  index: number;
  style: CSSProperties;
  highlight: Dispatch<SetStateAction<number>>;
  getHighlight: () => number;
  rowData: T;
}

export interface ListProps<T = unknown> extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'children'
> {
  defaultHighlight?: number;
  scrollToDefaultHighlight?: boolean;
  collections: T[];
  children: (args: ListRowRenderArgs<T>) => ReactNode;
  className?: string;
}

function List<T = unknown>({
  defaultHighlight = 0,
  scrollToDefaultHighlight = false,
  collections,
  children,
  className = '',
  ...restProps
}: ListProps<T>) {
  const scrollableNodeRef = useRef<HTMLDivElement>(null);
  const [highlight, updateHighlight] = useState(defaultHighlight);

  useLayoutEffect(() => {
    if (isEqual(scrollToDefaultHighlight, true)) {
      scrollableNodeRef.current?.scrollTo?.(
        0,
        Math.max(0, (defaultHighlight - 1) * 48 + 8),
      );
    }
  }, [defaultHighlight, scrollToDefaultHighlight]);

  return (
    <div className={cn('list', className)} {...restProps}>
      <SimpleBar
        style={{ width: '100%', height: '100%' }}
        scrollableNodeProps={{ ref: scrollableNodeRef }}
      >
        {times(collections.length, (index) => {
          const defaultArgs: ListRowRenderArgs<T> = {
            index,

            style: {},

            highlight: updateHighlight,
            getHighlight: () => highlight,

            rowData: collections[index],
          };

          return children(defaultArgs);
        })}
      </SimpleBar>
    </div>
  );
}

export default List;
