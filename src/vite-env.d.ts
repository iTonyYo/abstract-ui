/// <reference types="vite/client" />

declare module 'is-fn' {
  export default function isFn(
    value: unknown,
  ): value is (...args: unknown[]) => unknown;
}
