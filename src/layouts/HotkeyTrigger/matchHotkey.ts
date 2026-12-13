export interface HotkeyEventLike {
  key: string;
  code?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: EventTarget | null;
}

export interface ParsedHotkey {
  shift: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  key: string;
}

export function parseHotkeyCombo(combo: string): ParsedHotkey {
  const tokens = combo
    .trim()
    .toLowerCase()
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);

  let shift = false;
  let ctrl = false;
  let meta = false;
  let alt = false;
  let key = '';

  for (const token of tokens) {
    if (token === 'shift') {
      shift = true;
    } else if (token === 'ctrl' || token === 'control') {
      ctrl = true;
    } else if (token === 'meta' || token === 'cmd' || token === 'command') {
      meta = true;
    } else if (token === 'alt' || token === 'option') {
      alt = true;
    } else {
      key = token;
    }
  }

  return { shift, ctrl, meta, alt, key };
}

export function isEditableTarget(
  target: EventTarget | null | undefined,
): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }

  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
  };

  const tag = el.tagName?.toUpperCase() ?? '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }

  if (el.isContentEditable) {
    return true;
  }

  const editableAttr = el.getAttribute?.('contenteditable');
  return editableAttr === '' || editableAttr === 'true';
}

/**
 * 匹配键盘快捷键组合（兼容美式键盘与中文输入法下 Shift + / -> ? / ？）。
 */
export function matchHotkey(
  event: HotkeyEventLike,
  combo: string,
  options: { allowInInput?: boolean } = {},
): boolean {
  if (!options.allowInInput && isEditableTarget(event.target)) {
    return false;
  }

  const parsed = parseHotkeyCombo(combo);
  if (!parsed.key) {
    return false;
  }

  if (Boolean(event.ctrlKey) !== parsed.ctrl) {
    return false;
  }
  if (Boolean(event.metaKey) !== parsed.meta) {
    return false;
  }
  if (Boolean(event.altKey) !== parsed.alt) {
    return false;
  }

  const rawKey = (event.key ?? '').toLowerCase();

  if (parsed.key === '?') {
    const shiftPressed = Boolean(event.shiftKey);
    if (parsed.shift && !shiftPressed && rawKey !== '?' && rawKey !== '？') {
      return false;
    }
    return (
      rawKey === '?' ||
      rawKey === '？' ||
      (shiftPressed && event.code === 'Slash')
    );
  }

  if (Boolean(event.shiftKey) !== parsed.shift) {
    return false;
  }

  return rawKey === parsed.key;
}
