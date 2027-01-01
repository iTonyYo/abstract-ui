import {
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type Dispatch,
  type HTMLAttributes,
  type SetStateAction,
} from 'react';
import cn from 'classnames';

import times from 'lodash-es/times.js';
import stubFalse from 'lodash-es/stubFalse.js';
import map from 'lodash-es/map.js';
import isEmpty from 'lodash-es/isEmpty.js';
import indexOf from 'lodash-es/indexOf.js';
import join from 'lodash-es/join.js';
import trim from 'lodash-es/trim.js';
import split from 'lodash-es/split.js';

import InputSingleChar from 'components/InputSingleChar';

import IdenticalGrid from 'layouts/IdenticalGrid';
import IGItem from 'layouts/IGItem';

import './InputGroupSingleChar.css';

const LOADER_KEYFRAME_COUNT = 6;

const createEmptyValues = (charCount: number): string[] =>
  times(charCount, () => '');

export interface InputGroupSingleCharActions {
  retype: () => void;
  reset: () => void;
}

export interface InputGroupSingleCharCompletePayload {
  value: string;
  actions: InputGroupSingleCharActions;
}

export interface InputGroupSingleCharProps extends HTMLAttributes<HTMLDivElement> {
  charCount: number;
  width: number;
  gap: number;
  then?: (payload: InputGroupSingleCharCompletePayload) => void;
  className?: string;
  inputClass?: string;
  style?: CSSProperties;
}

/**
 * 禁止自动提交，用户输入后，可能会因发现自己输入错
 * 误而修改，自动提交会导致用户没有机会立马修改，必
 * 须等候 `then()` 执行完毕，才可能有机会修改，这
 * 很耽误时间。
 *
 * 验证（规则：没空）
 *  - [X] 未通过验证聚焦从左往右第一个报错的输入框
 *
 * then({value, actions: {retype, reset}})
 *  - [X] retype，重新输入
 *  - [X] reset，清空
 *
 * 待办：
 *  - [ ] 将验证逻辑分离，以 `props` 的方式传入；
 *  - [ ] `then()` 执行时机：回车；
 *  - [ ] 支持自定义加载状态；
 *  - [ ] 是否保留报错状态，提供可配置的空间，如：出错的输入框显示成红色的；
 */
function InputGroupSingleChar({
  charCount,
  width,
  gap,
  then = () => {},

  className = '',
  inputClass = '',

  ...restProps
}: InputGroupSingleCharProps) {
  const [inputting, updateInputtingIndex] = useState(0);
  const [processing, updateProcessStatus] = useState(false);
  const [resetEpoch, setResetEpoch] = useState(0);
  const [cachedError, updateCachedError] = useState<boolean[]>(() =>
    times(charCount, stubFalse),
  );
  const [cachedValues, updateCachedValues] = useState<string[]>(() =>
    createEmptyValues(charCount),
  );
  const [prevCharCount, setPrevCharCount] = useState(charCount);

  if (prevCharCount !== charCount) {
    setPrevCharCount(charCount);
    updateCachedValues(createEmptyValues(charCount));
    updateCachedError(times(charCount, stubFalse));
    updateInputtingIndex(0);
    setResetEpoch((epoch) => epoch + 1);
  }

  return (
    <div
      className={cn('border-box ipts-group-single-char', className)}
      {...restProps}
    >
      {!processing ? (
        <IdenticalGrid
          key={resetEpoch}
          gap={gap}
          columnCount={charCount}
          width={width}
        >
          {times(charCount, (index) => (
            <IGItem key={`${resetEpoch}_${index}`} className="inputting">
              <InputSingleChar
                className={inputClass}
                focus={inputting === index}
                tabIndex={index}
                error={cachedError[index]}
                defaultValue={cachedValues[index] ?? ''}
                onDelete={({ tabIndex }) =>
                  handleDelete({
                    tabIndex,
                    updateInputtingIndex,
                  })
                }
                onPaste={(e) =>
                  handlePaste({
                    e,
                    charCount,
                    updateCachedValues,
                    updateCachedError,
                    updateInputtingIndex,
                    updateProcessStatus,
                    setResetEpoch,
                    onComplete: then,
                  })
                }
                afterChange={({ value, nextIndex }) =>
                  handleChange({
                    value,
                    nextIndex,
                    index,
                    charCount,
                    cachedValues,
                    updateCachedValues,
                    updateCachedError,
                    updateInputtingIndex,
                    updateProcessStatus,
                    setResetEpoch,
                    onComplete: then,
                  })
                }
              />
            </IGItem>
          ))}
        </IdenticalGrid>
      ) : (
        <LoaderRender gap={gap} charCount={charCount} width={width} />
      )}
    </div>
  );
}

interface StateHandlers {
  charCount: number;
  updateCachedValues: Dispatch<SetStateAction<string[]>>;
  updateCachedError: Dispatch<SetStateAction<boolean[]>>;
  updateInputtingIndex: Dispatch<SetStateAction<number>>;
  updateProcessStatus: Dispatch<SetStateAction<boolean>>;
  setResetEpoch: Dispatch<SetStateAction<number>>;
  onComplete: (payload: InputGroupSingleCharCompletePayload) => void;
}

function handlePaste({
  e,
  charCount,
  updateCachedValues,
  updateCachedError,
  updateInputtingIndex,
  updateProcessStatus,
  setResetEpoch,
  onComplete,
}: StateHandlers & { e: ClipboardEvent<HTMLInputElement> }) {
  const copied = split(e.clipboardData.getData('text/plain'), '');
  const nextValues = times(charCount, (idx) =>
    isEmpty(copied[idx]) ? '' : copied[idx],
  );

  updateCachedValues(nextValues);

  validate({
    charCount,
    values: nextValues,
    updateCachedValues,
    updateCachedError,
    updateInputtingIndex,
    updateProcessStatus,
    setResetEpoch,
    onComplete,
  });
}

function handleChange({
  value,
  nextIndex,
  index,
  charCount,
  cachedValues,
  updateCachedValues,
  updateCachedError,
  updateInputtingIndex,
  updateProcessStatus,
  setResetEpoch,
  onComplete,
}: StateHandlers & {
  value: string;
  nextIndex: number;
  index: number;
  cachedValues: string[];
}) {
  const nextValues = [...cachedValues];
  nextValues[index] = value;
  updateCachedValues(nextValues);

  if (nextIndex === charCount && !isEmpty(value)) {
    validate({
      charCount,
      values: nextValues,
      updateCachedValues,
      updateCachedError,
      updateInputtingIndex,
      updateProcessStatus,
      setResetEpoch,
      onComplete,
    });

    return;
  }

  if (!isEmpty(value)) {
    updateInputtingIndex(nextIndex);
  }
}

function validate({
  charCount,
  values,
  updateCachedValues,
  updateCachedError,
  updateInputtingIndex,
  updateProcessStatus,
  setResetEpoch,
  onComplete,
}: StateHandlers & { values: string[] }) {
  const errorStatues = getErrorStatus(values);

  if (hasError(errorStatues)) {
    updateCachedError(errorStatues);
    updateInputtingIndex(indexOf(errorStatues, true));
    return;
  }

  updateInputtingIndex(0);
  updateProcessStatus(true);

  onComplete({
    value: trim(join(values, '')),
    actions: {
      retype: () => {
        updateCachedError(times(charCount, stubFalse));
        updateProcessStatus(false);
      },

      reset: () => {
        updateCachedValues(createEmptyValues(charCount));
        updateCachedError(times(charCount, stubFalse));
        updateProcessStatus(false);
        setResetEpoch((epoch) => epoch + 1);
      },
    },
  });
}

function handleDelete({
  tabIndex,
  updateInputtingIndex,
}: {
  tabIndex: number;
  updateInputtingIndex: Dispatch<SetStateAction<number>>;
}) {
  if (tabIndex) updateInputtingIndex(tabIndex - 1);
}

function getErrorStatus(target: string[]): boolean[] {
  return map(target, (val) => isEmpty(val));
}

function hasError(errorStatues: boolean[]): boolean {
  return indexOf(errorStatues, true) !== -1;
}

function LoaderRender({
  gap,
  charCount,
  width,
}: {
  gap: number;
  charCount: number;
  width: number;
}) {
  return (
    <IdenticalGrid gap={gap} columnCount={charCount} width={width}>
      {times(charCount, (index) => (
        <IGItem
          key={`${index}-`}
          className="activating"
          style={{
            animationName: `phs-${(index % LOADER_KEYFRAME_COUNT) + 1}`,
          }}
        />
      ))}
    </IdenticalGrid>
  );
}

export default InputGroupSingleChar;
