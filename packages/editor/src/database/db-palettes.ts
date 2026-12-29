/**
 * Theme-aware chart palettes synced natively with editor.qipao.world's 14 Bear palettes
 * (7 light + 7 dark) and `sketch` hand-drawn mode.
 */

export interface DbResolvedPalette {
  isDark: boolean;
  isSketch: boolean;
  paletteId: string;
  accent: string;
  ink: string;
  inkSecondary: string;
  muted: string;
  border: string;
  gridLine: string;
  surface: string;
  bg: string;
  fontFamily: string;
  defaultCurve: 'spline' | 'linear';
  defaultLineWidth: number;
  defaultAreaAlpha: number;
  series: readonly string[];
}

const DEFAULT_DARK_SERIES = [
  '#6aa8f8',
  '#46c88a',
  '#f0a13a',
  '#f26d6d',
  '#b491f8',
  '#56d2dc',
  '#f082b8',
  '#c9d86c',
] as const;

const DEFAULT_LIGHT_SERIES = [
  '#2563eb',
  '#15803d',
  '#c96f0a',
  '#c9404b',
  '#7c3aed',
  '#0e7490',
  '#be3b77',
  '#657a1c',
] as const;

const NAMED_PALETTE_SERIES: Record<string, readonly string[]> = {
  'red-graphite': ['#c9404b', '#2563eb', '#15803d', '#c96f0a', '#7c3aed', '#0e7490', '#be3b77', '#6b7280'],
  'high-contrast-blue': ['#2563eb', '#0d9488', '#d97706', '#dc2626', '#7c3aed', '#0284c7', '#db2777', '#4f46e5'],
  'solarized-light': ['#268bd2', '#859900', '#cb4b16', '#dc322f', '#6c71c4', '#2aa198', '#d33682', '#b58900'],
  'mist-gray': ['#374151', '#2563eb', '#0f766e', '#b45309', '#be123c', '#6d28d9', '#0369a1', '#4d7c0f'],
  'rose-duotone': ['#be4b68', '#5b6abf', '#2f855a', '#c05621', '#805ad5', '#0e7490', '#b7791f', '#4a5568'],
  'olive-paper': ['#4d7c4f', '#2b6cb0', '#b7791f', '#c53030', '#6b46c1', '#2c7a7b', '#b83280', '#718096'],
  'sketch-light': ['#2b647a', '#b85042', '#4a7c59', '#c07a28', '#6b5b95', '#3d7a80', '#a8577e', '#5a6069'],
  'dark-graphite': DEFAULT_DARK_SERIES,
  charcoal: ['#74b3f5', '#4fd195', '#f5b041', '#f16c6c', '#b794f6', '#63d6e2', '#f287bd', '#d4e16c'],
  'solarized-dark': ['#2aa198', '#268bd2', '#b58900', '#cb4b16', '#dc322f', '#6c71c4', '#859900', '#d33682'],
  dieci: ['#f472b6', '#60a5fa', '#34d399', '#fbbf24', '#fb7185', '#a78bfa', '#38bdf8', '#a3e635'],
  cobalt: ['#facc15', '#60a5fa', '#4ade80', '#fb923c', '#f472b6', '#c084fc', '#22d3ee', '#e2e8f0'],
  gotham: ['#34d399', '#38bdf8', '#fbbf24', '#f87171', '#a78bfa', '#2dd4bf', '#fb7185', '#cbd5e1'],
  'sketch-dark': ['#7ebcd4', '#e0897c', '#7ec494', '#e6b86a', '#b39ddb', '#6bc5cf', '#dc96b8', '#a8b2be'],
};

export const DB_COLOR_SWATCHES: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#6aa8f8', label: '晴蓝' },
  { hex: '#46c88a', label: '青绿' },
  { hex: '#f0a13a', label: '琥珀' },
  { hex: '#ea514e', label: '绯红' },
  { hex: '#a38bfa', label: '薰衣草' },
  { hex: '#56d2dc', label: '湖青' },
  { hex: '#e882b4', label: '玫粉' },
  { hex: '#8e96a3', label: '石板灰' },
];

export function colorWithAlpha(color: string, alpha: number): string {
  const safeAlpha = Math.max(0, Math.min(1, alpha));
  const trimmed = (color ?? '').trim();
  const hex = trimmed.startsWith('#') ? trimmed.slice(1) : '';
  if (hex.length === 6 && /^[0-9a-fA-F]{6}$/.test(hex)) {
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
  }
  if (hex.length === 3 && /^[0-9a-fA-F]{3}$/.test(hex)) {
    const r = Number.parseInt(hex[0]! + hex[0]!, 16);
    const g = Number.parseInt(hex[1]! + hex[1]!, 16);
    const b = Number.parseInt(hex[2]! + hex[2]!, 16);
    return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
  }
  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(trimmed);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${safeAlpha})`;
  }
  return trimmed || `rgba(106, 168, 248, ${safeAlpha})`;
}

function readCssToken(el: HTMLElement | null, name: string, fallback: string): string {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') return fallback;
  try {
    const target = el ?? document.documentElement;
    const val = getComputedStyle(target).getPropertyValue(name).trim();
    if (val) return val;
    const rootVal = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return rootVal || fallback;
  } catch {
    return fallback;
  }
}

export function resolveDbPalette(params: {
  el?: HTMLElement | null;
  colorScheme?: 'dark' | 'light';
  themePalette?: string;
  editorStyle?: 'default' | 'sketch';
}): DbResolvedPalette {
  const docEl = typeof document !== 'undefined' ? document.documentElement : null;
  const domTheme = docEl?.dataset?.theme;
  const isDark = params.colorScheme
    ? params.colorScheme === 'dark'
    : domTheme !== 'light';
  const paletteId =
    params.themePalette ||
    docEl?.dataset?.palette ||
    (isDark ? 'dark-graphite' : 'red-graphite');
  const isSketch =
    params.editorStyle === 'sketch' ||
    docEl?.dataset?.style === 'sketch' ||
    paletteId.startsWith('sketch-');

  const fallbackAccent = isDark ? '#6aa8f8' : '#2563eb';
  const fallbackInk = isDark ? '#f0f1f3' : '#202124';
  const fallbackInk2 = isDark ? '#c9cdd4' : '#3c4043';
  const fallbackMuted = isDark ? '#989ea8' : '#5f6368';
  const fallbackBorder = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)';
  const fallbackSurface = isDark ? '#232527' : '#ffffff';
  const fallbackBg = isDark ? '#1b1d1e' : '#fcfcfa';

  const accent = readCssToken(params.el ?? null, '--qe-accent', fallbackAccent);
  const ink = readCssToken(params.el ?? null, '--qe-ink', fallbackInk);
  const inkSecondary = readCssToken(params.el ?? null, '--qe-ink-secondary', fallbackInk2);
  const muted = readCssToken(params.el ?? null, '--qe-ink-muted', fallbackMuted);
  const border = readCssToken(params.el ?? null, '--qe-border-strong', fallbackBorder);
  const surface = readCssToken(params.el ?? null, '--qe-surface', fallbackSurface);
  const bg = readCssToken(params.el ?? null, '--qe-bg', fallbackBg);
  const gridLine = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.08)';

  const sansFont = readCssToken(
    params.el ?? null,
    '--qe-font-sans',
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif',
  );
  const handFont = readCssToken(
    params.el ?? null,
    '--hand-font',
    '"LXGW WenKai TC", "LXGW WenKai", "Kaiti SC", "STKaiti", "PingFang SC", cursive, sans-serif',
  );

  const baseSeries =
    NAMED_PALETTE_SERIES[paletteId] ?? (isDark ? DEFAULT_DARK_SERIES : DEFAULT_LIGHT_SERIES);
  // Harmonize first series slot with CSS accent only when no palette table matched explicitly.
  const series = NAMED_PALETTE_SERIES[paletteId]
    ? baseSeries
    : [accent, ...baseSeries.filter((c) => c.toLowerCase() !== accent.toLowerCase())].slice(0, 8);

  return {
    isDark,
    isSketch,
    paletteId,
    accent,
    ink,
    inkSecondary,
    muted,
    border,
    gridLine,
    surface,
    bg,
    fontFamily: isSketch ? handFont : sansFont,
    defaultCurve: isSketch ? 'linear' : 'spline',
    defaultLineWidth: isSketch ? 1.8 : 2,
    defaultAreaAlpha: isDark ? 0.22 : 0.15,
    series,
  };
}
