/**
 * Platform and modifier-key helpers with zero DOM or React dependencies.
 * Respects macOS Cocoa Ctrl+ cursor movement keys (`Ctrl+A/E/N/P/F/B/D/H/K`).
 */

export interface ShortcutKeyEvent {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return true;
  const plat = (navigator.platform || navigator.userAgent || '').toLowerCase();
  return plat.includes('mac') || plat.includes('iphone') || plat.includes('ipad');
}

const MAC_COCOA_CONTROL_KEYS = new Set(['a', 'e', 'n', 'p', 'f', 'b', 'd', 'h', 'k']);

/**
 * On macOS, `Ctrl+A/E/N/P/F/B/D/H/K` (without Cmd/Alt) are native Cocoa caret movements,
 * not app shortcuts (`Cmd+A` is Select All; `Ctrl+A` moves to line start).
 */
export function isMacCocoaControlMovement(ev: ShortcutKeyEvent): boolean {
  if (!isMacPlatform()) return false;
  if (!ev.ctrlKey || ev.metaKey || ev.altKey) return false;
  return MAC_COCOA_CONTROL_KEYS.has(ev.key.toLowerCase());
}

/**
 * Detect whether a keydown should be treated as a platform primary modifier command
 * (avoiding treating macOS `Ctrl+A` as `Cmd+A`).
 */
export function hasPrimaryCommandModifier(ev: ShortcutKeyEvent): boolean {
  if (isMacPlatform()) {
    return ev.metaKey && !ev.ctrlKey;
  }
  return ev.ctrlKey || ev.metaKey;
}
