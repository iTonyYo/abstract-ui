import HotkeyTrigger from './HotkeyTrigger.tsx';

export {
  isEditableTarget,
  matchHotkey,
  parseHotkeyCombo,
} from './matchHotkey.ts';
export type { HotkeyEventLike, ParsedHotkey } from './matchHotkey.ts';
export { useHotkey } from './useHotkey.ts';
export type { UseHotkeyOptions } from './useHotkey.ts';
export type { HotkeyTriggerProps } from './HotkeyTrigger.tsx';
export default HotkeyTrigger;
