import { describe, expect, test } from 'bun:test';

import debounce from 'utilities/debounce';
import filter from 'utilities/filter';
import floor from 'utilities/floor';
import forEach from 'utilities/forEach';
import get from 'utilities/get';
import has from 'utilities/has';
import hasDigit from 'utilities/hasDigit';
import hasDigitLeterSize from 'utilities/hasDigitLeterSize';
import hasDigitSize from 'utilities/hasDigitSize';
import hasLowerCase from 'utilities/hasLowerCase';
import hasUpperCase from 'utilities/hasUpperCase';
import includes from 'utilities/includes';
import indexOf from 'utilities/indexOf';
import isArray from 'utilities/isArray';
import isEmail from 'utilities/isEmail';
import isEmpty from 'utilities/isEmpty';
import isEqual from 'utilities/isEqual';
import isFunction from 'utilities/isFunction';
import isNaNUtil from 'utilities/isNaN';
import isNil from 'utilities/isNil';
import isNumber from 'utilities/isNumber';
import isPhoneCN from 'utilities/isPhoneCN';
import isPlainObject from 'utilities/isPlainObject';
import isStrongPassword from 'utilities/isStrongPassword';
import join from 'utilities/join';
import keys from 'utilities/keys';
import lowerCase from 'utilities/lowerCase';
import map from 'utilities/map';
import merge from 'utilities/merge';
import noop from 'utilities/noop';
import now from 'utilities/now';
import omit from 'utilities/omit';
import parse2dSizeProp from 'utilities/parse2dSizeProp';
import pick from 'utilities/pick';
import pickBy from 'utilities/pickBy';
import random from 'utilities/random';
import size from 'utilities/size';
import stubArray from 'utilities/stubArray';
import stubObject from 'utilities/stubObject';
import times from 'utilities/times';

describe('utilities', () => {
  test('lodash-es and third-party thin wrappers work cleanly', () => {
    expect(typeof debounce).toBe('function');
    expect(filter([1, 2, 3], (n) => n > 1)).toEqual([2, 3]);
    expect(floor(4.9)).toBe(4);
    const seen: number[] = [];
    forEach([1, 2], (v) => seen.push(v));
    expect(seen).toEqual([1, 2]);
    expect(get({ a: { b: 2 } }, 'a.b')).toBe(2);
    expect(has({ a: 1 }, 'a')).toBe(true);
    expect(includes([1, 2, 3], 2)).toBe(true);
    expect(indexOf(['a', 'b'], 'b')).toBe(1);
    expect(isArray([])).toBe(true);
    expect(isEmpty('')).toBe(true);
    expect(isEqual({ a: [1, 2] }, { a: [1, 2] })).toBe(true);
    expect(isFunction(() => {})).toBe(true);
    expect(isFunction(123)).toBe(false);
    expect(isNaNUtil(Number.NaN)).toBe(true);
    expect(isNil(null)).toBe(true);
    expect(isNumber(42)).toBe(true);
    expect(isPlainObject({ x: 1 })).toBe(true);
    expect(join(['a', 'b'], '-')).toBe('a-b');
    expect(keys({ a: 1, b: 2 })).toEqual(['a', 'b']);
    expect(lowerCase('FooBar')).toBe('foo bar');
    expect(map([1, 2], (x) => x * 2)).toEqual([2, 4]);
    expect(merge({ a: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 });
    expect(noop()).toBeUndefined();
    expect(typeof now()).toBe('number');
    expect(omit({ a: 1, b: 2 }, ['a'])).toEqual({ b: 2 });
    expect(pick({ a: 1, b: 2 }, ['a'])).toEqual({ a: 1 });
    expect(pickBy({ a: 1, b: 0 }, Boolean)).toEqual({ a: 1 });
    expect(random(1, 1)).toBe(1);
    expect(size('abcd')).toBe(4);
    expect(stubArray()).toEqual([]);
    expect(stubObject()).toEqual({});
    expect(times(3, (i) => i)).toEqual([0, 1, 2]);
  });

  test('custom validators and parse2dSizeProp behave as expected', () => {
    expect(hasDigit('abc1')).toBe(true);
    expect(hasDigit('abc')).toBe(false);
    expect(hasLowerCase('AbC')).toBe(true);
    expect(hasUpperCase('aBc')).toBe(true);
    expect(hasDigitSize('12345678')).toBe(true);
    expect(hasDigitSize('123')).toBe(false);
    expect(hasDigitLeterSize('abcd1234')).toBe(true);
    expect(hasDigitLeterSize('12345678')).toBe(false);
    expect(isStrongPassword('Abcd1234!')).toBe(true);
    expect(isStrongPassword('weak')).toBe(false);
    expect(isEmail.test('dev@qipao.app')).toBe(true);
    expect(isPhoneCN.test('13800138000')).toBe(true);

    expect(
      parse2dSizeProp({
        size: '200px',
        placeholder: { width: 'auto', height: 'auto' },
      }),
    ).toEqual({ width: '200px', height: '200px' });

    expect(
      parse2dSizeProp({
        size: '240px 480px',
        placeholder: { width: 'auto', height: 'auto' },
      }),
    ).toEqual({ width: '240px', height: '480px' });

    expect(
      parse2dSizeProp({
        size: '   ',
        placeholder: { width: 'auto', height: 'auto' },
      }),
    ).toEqual({ width: 'auto', height: 'auto' });
  });
});
