import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import './elements/math.css';
import { parseMathBlockContent } from '@qipao/markdown';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const KATEX_SAFE_OPTIONS = {
  throwOnError: false,
  trust: false,
  strict: 'ignore' as const,
  output: 'htmlAndMathml' as const,
  maxExpand: 1000,
  maxSize: 20,
};

export interface MathFormulaProps {
  tex: string;
  displayMode?: boolean;
  className?: string;
  rawStart?: number;
  rawEnd?: number;
}

/**
 * Render a LaTeX expression using KaTeX's direct DOM API (`katex.render`) with
 * `trust: false` and strict expansion/size caps — zero `dangerouslySetInnerHTML`.
 */
export function renderKatexIntoElement(
  el: HTMLElement,
  tex: string,
  displayMode: boolean,
): void {
  const source = tex.trim();
  if (!source) {
    el.textContent = displayMode ? '输入 LaTeX 公式…' : '$';
    el.classList.add('is-empty');
    return;
  }
  el.classList.remove('is-empty');
  try {
    katex.render(source, el, {
      ...KATEX_SAFE_OPTIONS,
      displayMode,
    });
  } catch (err) {
    const ParserCtor =
      typeof window !== 'undefined' && typeof window.DOMParser === 'function'
        ? window.DOMParser
        : typeof DOMParser === 'function'
          ? DOMParser
          : null;
    if (err instanceof Error && err.message.includes('quirks mode') && ParserCtor) {
      const markup = katex.renderToString(source, {
        ...KATEX_SAFE_OPTIONS,
        displayMode,
      });
      const parsed = new ParserCtor().parseFromString(markup, 'text/html');
      el.replaceChildren(...Array.from(parsed.body.childNodes));
      return;
    }
    el.textContent = source;
  }
}

export function MathFormula({
  tex,
  displayMode = false,
  className,
  rawStart,
  rawEnd,
}: MathFormulaProps) {
  const ref = useRef<HTMLSpanElement | null>(null);

  useIsomorphicLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    renderKatexIntoElement(el, tex, displayMode);
  }, [displayMode, tex]);

  return (
    <span
      ref={ref}
      className={`qe-math-inline${displayMode ? ' is-display' : ''}${className ? ` ${className}` : ''}`}
      data-rs={rawStart}
      data-re={rawEnd}
      data-md-math={displayMode ? 'block' : 'inline'}
      role="math"
      aria-label={tex}
    >
      {tex}
    </span>
  );
}

export interface MathBlockProps {
  raw: string;
  copyLabel?: string;
  copiedLabel?: string;
  deleteLabel?: string;
  onClick?: (ev: React.MouseEvent<HTMLDivElement>) => void;
  onDelete?: () => void;
}

export function MathBlock({
  raw,
  copyLabel = '复制',
  copiedLabel = '已复制',
  deleteLabel = '删除',
  onClick,
  onDelete,
}: MathBlockProps) {
  const tex = parseMathBlockContent(raw);
  const [copied, setCopied] = useState(false);
  const mathRef = useRef<HTMLDivElement | null>(null);

  useIsomorphicLayoutEffect(() => {
    const el = mathRef.current;
    if (!el) return;
    renderKatexIntoElement(el, tex, true);
  }, [tex]);

  return (
    <div
      className="qe-math-block"
      data-md-math-block=""
      onClick={onClick}
    >
      <div
        ref={mathRef}
        className="qe-math-block-render"
        role="math"
        aria-label={tex || '空行间公式'}
      >
        {tex || '点击输入 LaTeX 行间公式'}
      </div>
      {(tex || onDelete) && (
        <div className="qe-math-actions">
          {tex && (
            <button
              type="button"
              className="qe-code-copy qe-math-copy-btn"
              aria-label={copyLabel}
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={(ev) => {
                ev.stopPropagation();
                void navigator.clipboard?.writeText(tex);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              }}
            >
              {copied ? copiedLabel : copyLabel}
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="qe-code-copy qe-block-delete-btn"
              aria-label={deleteLabel}
              title={deleteLabel}
              data-md-math-delete=""
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={(ev) => {
                ev.stopPropagation();
                onDelete();
              }}
            >
              {deleteLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
