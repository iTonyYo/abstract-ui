import { useState, useRef, useEffect } from 'react';
import PropTypes from 'prop-types';
import cn from 'classnames';

import isEmpty from 'lodash-es/isEmpty.js';
import size from 'lodash-es/size.js';

import './InputSingleChar.css';

function InputSingleChar({
  className = '',

  defaultValue = '',

  tabIndex,
  focus = false,
  error = false,

  afterChange = () => {},
  onDelete = () => {},
  onPaste = () => {},

  ...restProps
}) {
  const [value, updateValue] = useState(defaultValue);
  const [prevDefaultValue, setPrevDefaultValue] = useState(defaultValue);
  const eleIpt = useRef(null);

  if (prevDefaultValue !== defaultValue) {
    setPrevDefaultValue(defaultValue);
    updateValue(defaultValue);
  }

  useEffect(() => {
    if (focus) {
      eleIpt.current?.focus();
    }
  }, [focus]);

  return (
    <input
      ref={eleIpt}
      type="text"
      className={cn('input-single-char text-center', { error }, className)}
      value={value}
      onKeyDown={(e) => {
        if (e.key === 'Backspace') {
          if (isEmpty(e.currentTarget.value)) {
            onDelete({
              tabIndex,
            });
          }
        }
      }}
      onPaste={(e) => {
        e.preventDefault();
        const text = e.clipboardData.getData('text/plain');
        if (size(text) > 1) {
          onPaste(e);
          return;
        }

        updateValue(text);
        afterChange({
          e,
          value: text,
          nextIndex: tabIndex + 1,
        });
      }}
      onChange={(e) => {
        const val = e.currentTarget.value;
        if (val.length <= 1) {
          updateValue(val);
          afterChange({
            e,
            value: val,
            nextIndex: tabIndex + 1,
          });
        }
      }}
      {...restProps}
    />
  );
}

InputSingleChar.propTypes = {
  defaultValue: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  afterChange: PropTypes.func,
  onDelete: PropTypes.func,
  onPaste: PropTypes.func,
  tabIndex: PropTypes.number,
  error: PropTypes.bool,

  id: PropTypes.string,
  className: PropTypes.string,
  style: PropTypes.object,
};

export default InputSingleChar;
