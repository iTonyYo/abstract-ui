import { useHotkey, type UseHotkeyOptions } from './useHotkey.ts';

export interface HotkeyTriggerProps extends UseHotkeyOptions {
  combo: string;
  onTrigger: (event: KeyboardEvent) => void;
}

/**
 * 原子行为组件：声明式绑定全局键盘快捷键，不渲染任何 DOM 节点。
 */
function HotkeyTrigger({
  combo,
  onTrigger,
  enabled = true,
  allowInInput = false,
  preventDefault = true,
}: HotkeyTriggerProps) {
  useHotkey(combo, onTrigger, { enabled, allowInInput, preventDefault });
  return null;
}

export default HotkeyTrigger;
