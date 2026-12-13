import { useEffect, useRef } from 'react';
import { matchHotkey } from './matchHotkey.ts';

export interface UseHotkeyOptions {
  enabled?: boolean;
  allowInInput?: boolean;
  preventDefault?: boolean;
}

export function useHotkey(
  combo: string,
  onTrigger: (event: KeyboardEvent) => void,
  options: UseHotkeyOptions = {},
): void {
  const {
    enabled = true,
    allowInInput = false,
    preventDefault = true,
  } = options;

  const callbackRef = useRef(onTrigger);

  useEffect(() => {
    callbackRef.current = onTrigger;
  }, [onTrigger]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return () => {};
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!matchHotkey(event, combo, { allowInInput })) {
        return;
      }
      if (preventDefault) {
        event.preventDefault();
      }
      callbackRef.current(event);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [combo, enabled, allowInInput, preventDefault]);
}

export default useHotkey;
