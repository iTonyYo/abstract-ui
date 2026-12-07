import { useState } from 'react';
import PropTypes from 'prop-types';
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

const createEmptyValues = (charCount) => times(charCount, () => '');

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
}) {
  const [inputting, updateInputtingIndex] = useState(0);
  const [processing, updateProcessStatus] = useState(false);
  const [cachedError, updateCachedError] = useState(() =>
    times(charCount, stubFalse),
  );
  const [cachedValues, updateCachedValues] = useState(() =>
    createEmptyValues(charCount),
  );
  const [prevCharCount, setPrevCharCount] = useState(charCount);

  if (prevCharCount !== charCount) {
    setPrevCharCount(charCount);
    updateCachedValues(createEmptyValues(charCount));
    updateCachedError(times(charCount, stubFalse));
    updateInputtingIndex(0);
  }

  return (
    <div
      className={cn('border-box ipts-group-single-char', className)}
      {...restProps}
    >
      {!processing ? (
        <IdenticalGrid gap={gap} columnCount={charCount} width={width}>
          {times(charCount, (index) => (
            <IGItem key={`_${index}`} className="inputting">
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
                    then,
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
                    then,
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

function handlePaste({
  e,
  charCount,
  updateCachedValues,
  updateCachedError,
  updateInputtingIndex,
  updateProcessStatus,
  then,
}) {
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
    then,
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
  then,
}) {
  const nextValues = [...cachedValues];
  nextValues[index] = value;
  updateCachedValues(nextValues);

  if (nextIndex === charCount) {
    validate({
      charCount,
      values: nextValues,
      updateCachedValues,
      updateCachedError,
      updateInputtingIndex,
      updateProcessStatus,
      then,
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
  then,
}) {
  const errorStatues = getErrorStatus(values);

  if (hasError(errorStatues)) {
    updateCachedError(errorStatues);
    updateInputtingIndex(indexOf(errorStatues, true));
    return;
  }

  updateInputtingIndex(0);
  updateProcessStatus(true);

  then({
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
      },
    },
  });
}

function handleDelete({ tabIndex, updateInputtingIndex }) {
  if (tabIndex) updateInputtingIndex(tabIndex - 1);
}

function getErrorStatus(target) {
  return map(target, (val) => isEmpty(val));
}

function hasError(errorStatues) {
  return indexOf(errorStatues, true) !== -1;
}

function LoaderRender({ gap, charCount, width }) {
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

InputGroupSingleChar.propTypes = {
  charCount: PropTypes.number.isRequired,
  width: PropTypes.number.isRequired,
  gap: PropTypes.number.isRequired,
  then: PropTypes.func.isRequired,

  id: PropTypes.string,
  className: PropTypes.string,
  style: PropTypes.object,
};

export default InputGroupSingleChar;
