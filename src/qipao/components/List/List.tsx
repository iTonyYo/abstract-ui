import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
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

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export function resolveListInitialScrollTop(defaultHighlight: number): number {
  if (defaultHighlight <= 0) {
    return 0;
  }
  return Math.max(0, (defaultHighlight - 1) * 48 + 10);
}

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
  /** 受控高亮索引；传入时以该索引为准，排序变化时可保持原选中项高亮不漂移 */
  activeIndex?: number;
  scrollToDefaultHighlight?: boolean;
  collections: T[];
  children: (args: ListRowRenderArgs<T>) => ReactNode;
  className?: string;
}

function List<T = unknown>({
  defaultHighlight = 0,
  activeIndex,
  scrollToDefaultHighlight = false,
  collections,
  children,
  className = '',
  ...restProps
}: ListProps<T>) {
  const scrollableNodeRef = useRef<HTMLDivElement>(null);
  const [internalHighlight, updateHighlight] = useState(defaultHighlight);
  const resolvedHighlight =
    typeof activeIndex === 'number' ? activeIndex : internalHighlight;
  const initialScrollTop = isEqual(scrollToDefaultHighlight, true)
    ? resolveListInitialScrollTop(defaultHighlight)
    : 0;

  useIsomorphicLayoutEffect(() => {
    if (isEqual(scrollToDefaultHighlight, true) && scrollableNodeRef.current) {
      scrollableNodeRef.current.scrollTop = initialScrollTop;
    }
  }, [initialScrollTop, scrollToDefaultHighlight]);

  return (
    <div
      className={cn('list', className)}
      data-initial-scroll-top={
        initialScrollTop > 0 ? String(initialScrollTop) : undefined
      }
      {...restProps}
    >
      <SimpleBar
        style={{ width: '100%', height: '100%' }}
        scrollableNodeProps={{ ref: scrollableNodeRef }}
      >
        {times(collections.length, (index) => {
          const defaultArgs: ListRowRenderArgs<T> = {
            index,

            style: {},

            highlight: updateHighlight,
            getHighlight: () => resolvedHighlight,

            rowData: collections[index],
          };

          return children(defaultArgs);
        })}
      </SimpleBar>
    </div>
  );
}

export default List;
