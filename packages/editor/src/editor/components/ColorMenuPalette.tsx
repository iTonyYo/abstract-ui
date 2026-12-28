/**
 * Shared 10-item color menu popover matching the editor's text-color and
 * highlight-background palettes (1 Default clear item + 9 named colors).
 */

import {
  BEAR_HIGHLIGHT_SWATCHES,
  BEAR_TEXT_COLOR_SWATCHES,
  type BearHighlightColor,
} from '../model/format-commands.ts';

export interface ColorMenuPaletteProps {
  kind: 'text' | 'highlight';
  activeColor: BearHighlightColor | null;
  isMixed?: boolean;
  below?: boolean;
  style?: React.CSSProperties;
  onSelect: (color: BearHighlightColor | null) => void;
}

export function ColorMenuPalette({
  kind,
  activeColor,
  isMixed = false,
  below = false,
  style,
  onSelect,
}: ColorMenuPaletteProps) {
  const isText = kind === 'text';
  const swatches = isText ? BEAR_TEXT_COLOR_SWATCHES : BEAR_HIGHLIGHT_SWATCHES;
  const menuLabel = isText ? '选择文字颜色' : '选择马克笔颜色';
  const defaultLabel = isText ? '默认文字' : '默认背景';
  const isDefaultActive = activeColor === null && !isMixed;

  return (
    <div
      className={`qe-color-menu${below ? ' is-below' : ''}`}
      style={style}
      role="menu"
      aria-label={menuLabel}
      data-md-sel-text-color-palette={isText ? '' : undefined}
      data-md-sel-highlight-palette={isText ? undefined : ''}
      onMouseDown={(ev) => ev.preventDefault()}
    >
      <button
        type="button"
        role="menuitemradio"
        aria-checked={isDefaultActive}
        aria-label={defaultLabel}
        title={isText ? '恢复默认文字颜色' : '清除马克笔背景'}
        data-md-sel-text-color-clear={isText ? '' : undefined}
        data-md-sel-highlight-clear={isText ? undefined : ''}
        className={`qe-color-menu-item${isDefaultActive ? ' is-active' : ''}`}
        onClick={(ev) => {
          ev.stopPropagation();
          onSelect(null);
        }}
      >
        <span
          className={`qe-color-menu-tile${isText ? ' is-text' : ' is-bg-default'}`}
          aria-hidden="true"
        >
          A
        </span>
        <span className="qe-color-menu-label">{defaultLabel}</span>
        {isDefaultActive && (
          <svg className="qe-color-menu-check" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m3.5 8.5 3 3 6-6.5" />
          </svg>
        )}
      </button>
      {swatches.map((swatch) => {
        const active = activeColor === swatch.color;
        return (
          <button
            key={swatch.color}
            type="button"
            role="menuitemradio"
            aria-checked={active}
            aria-label={swatch.label}
            title={active ? `取消${swatch.label}` : swatch.label}
            data-md-sel-text-color={isText ? swatch.color : undefined}
            data-md-sel-highlight-color={isText ? undefined : swatch.color}
            className={`qe-color-menu-item${active ? ' is-active' : ''}`}
            onClick={(ev) => {
              ev.stopPropagation();
              onSelect(swatch.color);
            }}
          >
            <span
              className={`qe-color-menu-tile${isText ? ' is-text' : ' is-bg'}`}
              style={{
                ['--qe-swatch-dark' as string]: swatch.swatchBg,
                ['--qe-swatch-light' as string]: swatch.swatchBgLight,
              }}
              aria-hidden="true"
            >
              A
            </span>
            <span className="qe-color-menu-label">{swatch.label}</span>
            {active && (
              <svg className="qe-color-menu-check" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m3.5 8.5 3 3 6-6.5" />
              </svg>
            )}
          </button>
        );
      })}
    </div>
  );
}
