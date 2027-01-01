import {
  useState,
  useRef,
  useEffect,
  useImperativeHandle,
  type ChangeEvent,
  type ClipboardEvent,
  type CSSProperties,
  type InputHTMLAttributes,
  type Ref,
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
  ref?: Ref<HTMLInputElement>;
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
  const eleIpt = useRef<HTMLInputElement | null>(null);
  const isComposingRef = useRef(false);
  const compStartValRef = useRef<string | null>(null);
  const lastCompCommittedRef = useRef<string | null>(null);
  const compResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (compResetTimerRef.current !== null) {
        window.clearTimeout(compResetTimerRef.current);
        compResetTimerRef.current = null;
      }
    };
  }, []);

  if (prevDefaultValue !== defaultValue) {
    setPrevDefaultValue(defaultValue);
    updateValue(defaultValue);
  }

  useEffect(() => {
    if (focus) {
      eleIpt.current?.focus();
    }
  }, [focus]);

  const {
    ref: callerRef,
    'aria-label': callerAriaLabel,
    onKeyDown: callerOnKeyDown,
    onChange: callerOnChange,
    onCompositionStart: callerOnCompositionStart,
    onCompositionEnd: callerOnCompositionEnd,
    ...domRestProps
  } = restProps;

  useImperativeHandle(callerRef, () => eleIpt.current!, []);

  const isLocked = Boolean(domRestProps.disabled || domRestProps.readOnly);

  return (
    <input
      type="text"
      {...domRestProps}
      ref={eleIpt}
      aria-label={callerAriaLabel ?? `第 ${tabIndex + 1} 位`}
      className={cn('input-single-char text-center', { error }, className)}
      value={value}
      onCompositionStart={(e) => {
        isComposingRef.current = true;
        compStartValRef.current = e.currentTarget.value;
        lastCompCommittedRef.current = null;
        if (compResetTimerRef.current !== null) {
          window.clearTimeout(compResetTimerRef.current);
          compResetTimerRef.current = null;
        }
        callerOnCompositionStart?.(e);
      }}
      onCompositionEnd={(e) => {
        isComposingRef.current = false;
        const startVal = compStartValRef.current;
        compStartValRef.current = null;
        callerOnCompositionEnd?.(e);
        if (e.defaultPrevented || isLocked) return;
        const val = e.currentTarget.value;
        const lastChar = val.length <= 1 ? val : (Array.from(val).at(-1) ?? '');
        if (startVal !== null && lastChar === startVal) {
          lastCompCommittedRef.current = null;
          if (String(value) !== lastChar) updateValue(lastChar);
          return;
        }
        lastCompCommittedRef.current = lastChar;
        if (compResetTimerRef.current !== null) {
          window.clearTimeout(compResetTimerRef.current);
        }
        compResetTimerRef.current = window.setTimeout(() => {
          compResetTimerRef.current = null;
          lastCompCommittedRef.current = null;
        }, 0);
        updateValue(lastChar);
        afterChange({
          e: e as unknown as ChangeEvent<HTMLInputElement>,
          value: lastChar,
          nextIndex: tabIndex + 1,
        });
      }}
      onKeyDown={(e) => {
        callerOnKeyDown?.(e);
        if (e.defaultPrevented || isLocked || e.nativeEvent.isComposing || e.keyCode === 229) return;
        lastCompCommittedRef.current = null;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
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
        if (isLocked) return;
        lastCompCommittedRef.current = null;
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
        callerOnChange?.(e);
        if (e.defaultPrevented || isLocked) return;
        const val = e.currentTarget.value;
        if (isComposingRef.current || (e.nativeEvent as InputEvent).isComposing) {
          updateValue(val);
          return;
        }
        const lastChar = val.length <= 1 ? val : (Array.from(val).at(-1) ?? '');
        if (lastCompCommittedRef.current !== null && lastChar === lastCompCommittedRef.current) {
          lastCompCommittedRef.current = null;
          return;
        }
        lastCompCommittedRef.current = null;
        updateValue(lastChar);
        afterChange({
          e,
          value: lastChar,
          nextIndex: tabIndex + 1,
        });
      }}
    />
  );
}

export default InputSingleChar;
