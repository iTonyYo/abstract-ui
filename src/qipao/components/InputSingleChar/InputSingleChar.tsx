import {
  useState,
  useRef,
  useEffect,
  type ChangeEvent,
  type ClipboardEvent,
  type CSSProperties,
  type InputHTMLAttributes,
} from 'react';
import cn from 'classnames';

import isEmpty from 'lodash-es/isEmpty.js';
import size from 'lodash-es/size.js';

import './InputSingleChar.css';

export interface InputSingleCharChangePayload {
  e: ChangeEvent<HTMLInputElement> | ClipboardEvent<HTMLInputElement>;
  value: string;
  nextIndex: number;
}

export interface InputSingleCharProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'defaultValue' | 'onPaste'
> {
  className?: string;
  defaultValue?: string | number;
  tabIndex?: number;
  focus?: boolean;
  error?: boolean;
  style?: CSSProperties;
  afterChange?: (payload: InputSingleCharChangePayload) => void;
  onDelete?: (payload: { tabIndex: number }) => void;
  onPaste?: (e: ClipboardEvent<HTMLInputElement>) => void;
}

function InputSingleChar({
  className = '',

  defaultValue = '',

  tabIndex = 0,
  focus = false,
  error = false,

  afterChange = () => {},
  onDelete = () => {},
  onPaste = () => {},

  ...restProps
}: InputSingleCharProps) {
  const [value, updateValue] = useState<string | number>(defaultValue);
  const [prevDefaultValue, setPrevDefaultValue] = useState<string | number>(
    defaultValue,
  );
  const eleIpt = useRef<HTMLInputElement>(null);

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

export default InputSingleChar;
