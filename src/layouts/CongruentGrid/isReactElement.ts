import { isValidElement, type ReactElement } from 'react';
import isFunction from 'is-fn';

interface NamedComponentType {
  displayName?: string;
  name?: string;
}

export default function isReactElement<P = Record<string, unknown>>(
  ele: unknown,
  name: string,
): ele is ReactElement<P> {
  if (!isValidElement(ele) || !isFunction(ele.type)) {
    return false;
  }

  const componentType = ele.type as NamedComponentType;
  return (componentType.displayName || componentType.name) === name;
}
