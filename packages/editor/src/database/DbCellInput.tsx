/**
 * Zero-jitter cell editor shared across `DbTableGrid` and `DbDataFieldEditor` Tab 2.
 * Preserves the exact `.qe-table-cell-edit-wrap` + `.qe-table-cell-sizer` + out-of-flow
 * `cols={1}` `<textarea>` DOM contract (0.00px column/row jump on cell activation).
 */

import { useEffect, useLayoutEffect, useRef } from 'react';

export function decodeCellBreaksForEdit(cell: string): string {
  return (cell ?? '').replace(/<br\s*\/?>/gi, '\n');
}

export function encodeCellBreaksForMarkdown(value: string): string {
  return (value ?? '').replace(/\r?\n/g, '<br>');
}

export interface DbCellInputProps {
  value: string;
  ariaLabel: string;
  align: 'left' | 'center' | 'right' | 'start';
  readOnly: boolean;
  onChangeValue: (next: string) => void;
  onPasteText?: (clipboardText: string) => boolean;
  onNavigate: (deltaRow: number, deltaCol: number) => void;
  onExit: () => void;
  onExitBelow?: () => void;
  onExitAbove?: () => void;
  localDraft?: boolean;
}

export function DbCellInput({
  value,
  ariaLabel,
  align,
  readOnly,
  onChangeValue,
  onPasteText,
  onNavigate,
  onExit,
  onExitBelow,
  onExitAbove,
  localDraft = false,
}: DbCellInputProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const exitingViaNavRef = useRef(false);
  const pendingCaretRef = useRef<number | null>(null);
  const editValue = decodeCellBreaksForEdit(value);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || pendingCaretRef.current === null) return;
    const pos = Math.max(0, Math.min(el.value.length, pendingCaretRef.current));
    pendingCaretRef.current = null;
    try {
      el.setSelectionRange(pos, pos);
    } catch {
      // ignore synthetic events
    }
  }, [editValue]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const len = el.value.length;
    try {
      el.setSelectionRange(len, len);
    } catch {
      // ignore synthetic events
    }
  }, []);

  const sizerContent = editValue
    ? editValue.endsWith('\n')
      ? `${editValue}\u200b`
      : editValue
    : '\u00a0';

  return (
    <div className="qe-table-cell-edit-wrap">
      <div
        className={`qe-table-cell-sizer${!editValue ? ' is-empty' : ''}`}
        style={{ textAlign: align }}
        aria-hidden="true"
      >
        {sizerContent}
      </div>
      <textarea
        ref={ref}
        rows={1}
        cols={1}
        className="qe-table-input qe-table-textarea"
        data-db-local-input={localDraft ? '' : undefined}
        data-qpw-inline-edit="true"
        value={editValue}
        readOnly={readOnly}
        aria-label={ariaLabel}
        style={{ textAlign: align }}
        onChange={(ev) => onChangeValue(encodeCellBreaksForMarkdown(ev.target.value))}
        onPaste={(ev) => {
          if (readOnly || !onPasteText) return;
          const text = ev.clipboardData?.getData('text/plain') ?? '';
          if (text && (text.includes('\t') || text.includes('\n'))) {
            if (onPasteText(text)) {
              ev.preventDefault();
              ev.stopPropagation();
            }
          }
        }}
        onBlur={() => {
          if (!exitingViaNavRef.current) onExit();
          exitingViaNavRef.current = false;
        }}
        onKeyDown={(ev) => {
          if (ev.nativeEvent.isComposing || ev.nativeEvent.keyCode === 229) return;
          const primaryMod = ev.metaKey || ev.ctrlKey;
          if (ev.key === 'Enter' && primaryMod && !ev.altKey) {
            ev.preventDefault();
            exitingViaNavRef.current = true;
            if (ev.shiftKey && onExitAbove) {
              onExitAbove();
              return;
            }
            if (!ev.shiftKey && onExitBelow) {
              onExitBelow();
              return;
            }
            onExit();
            return;
          }
          if (ev.key === 'Enter' && ev.shiftKey) {
            ev.preventDefault();
            const el = ev.currentTarget;
            const s = el.selectionStart ?? el.value.length;
            const e = el.selectionEnd ?? s;
            const next = `${el.value.slice(0, s)}\n${el.value.slice(e)}`;
            pendingCaretRef.current = s + 1;
            onChangeValue(encodeCellBreaksForMarkdown(next));
            return;
          }
          if (ev.key === 'Tab') {
            ev.preventDefault();
            exitingViaNavRef.current = true;
            onNavigate(0, ev.shiftKey ? -1 : 1);
            return;
          }
          if (ev.key === 'Enter' && !ev.shiftKey) {
            ev.preventDefault();
            exitingViaNavRef.current = true;
            onNavigate(1, 0);
            return;
          }
          if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            exitingViaNavRef.current = true;
            onExit();
          }
        }}
      />
    </div>
  );
}
