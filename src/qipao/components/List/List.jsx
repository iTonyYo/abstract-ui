import { useState, useRef, useLayoutEffect } from 'react';
import PropTypes from 'prop-types';
import cn from 'classnames';
import SimpleBar from 'simplebar-react';
import 'simplebar-react/dist/simplebar.min.css';

import times from 'utilities/times';
import isEqual from 'utilities/isEqual';

import './List.css';

function List({
  defaultHighlight = 0,
  scrollToDefaultHighlight = false,
  collections = [],
  children = () => {},
  className = '',
  ...restProps
}) {
  const scrollableNodeRef = useRef(null);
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
          const defaultArgs = {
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

List.propTypes = {
  collections: PropTypes.array.isRequired,
  children: PropTypes.func.isRequired,

  defaultHighlight: PropTypes.number,
  scrollToDefaultHighlight: PropTypes.bool,

  className: PropTypes.string,
};

export default List;
