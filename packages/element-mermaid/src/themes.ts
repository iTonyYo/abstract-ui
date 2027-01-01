import type { ThemeTokenSnapshot } from '@qipao/element-sdk';

export type MermaidLook = 'handDrawn' | 'classic';

export interface MermaidPaletteSpec {
  id: string;
  scheme: 'light' | 'dark';
  bg: string;
  surface: string;
  nodeBg: string;
  nodeAltBg: string;
  nodeStroke: string;
  clusterBg: string;
  clusterStroke: string;
  edgeStroke: string;
  edgeLabelBg: string;
  textColor: string;
  mutedText: string;
  accent: string;
  morandiFills: ReadonlyArray<string>;
  morandiStrokes: ReadonlyArray<string>;
  actorBg: string;
  actorStroke: string;
  signalColor: string;
  noteBg: string;
  noteStroke: string;
  activationBg: string;
  activationStroke: string;
}

const LIGHT_MORANDI_FILLS = ['#e8eff4', '#edf2ea', '#f4ece8', '#eeebf4', '#f3f1e5', '#e7f1f0'] as const;
const LIGHT_MORANDI_STROKES = ['#445d70', '#4c6246', '#75564a', '#5d5176', '#6b623b', '#3f635f'] as const;
const DARK_MORANDI_FILLS = ['#24313a', '#263228', '#352a27', '#2f2939', '#343123', '#233231'] as const;
const DARK_MORANDI_STROKES = ['#8cb3cc', '#95b88d', '#c49b8a', '#ab9bd0', '#bfb47f', '#84bab4'] as const;

// All strokes/accents calibrated for >= 3:1 graphical contrast (and >= 4.5:1 text accents) across all 14 palettes.
const PALETTE_OVERRIDES: Record<string, Partial<MermaidPaletteSpec>> = {
  'red-graphite': { bg: '#ffffff', surface: '#fafafb', accent: '#b9313d', edgeStroke: '#434a54', textColor: '#202124' },
  'high-contrast-blue': { bg: '#ffffff', surface: '#f8faff', accent: '#1d4ed8', edgeStroke: '#333d4b', textColor: '#171a1f' },
  'solarized-light': { bg: '#fdf6e3', surface: '#f5edd6', accent: '#856000', clusterBg: '#f4ecd5', edgeLabelBg: '#fdf6e3', textColor: '#2b383c' },
  'mist-gray': { bg: '#f5f6f7', surface: '#eceef0', accent: '#374151', edgeLabelBg: '#f5f6f7', textColor: '#252a30' },
  'rose-duotone': { bg: '#fdf7f8', surface: '#f6ecef', accent: '#a23856', clusterBg: '#f7edf0', edgeLabelBg: '#fdf7f8', textColor: '#33252a' },
  'olive-paper': { bg: '#f5f7f2', surface: '#ebf0e6', accent: '#3a663d', clusterBg: '#edf2e8', edgeLabelBg: '#f5f7f2', textColor: '#252f24' },
  'sketch-light': { bg: '#fafaf8', surface: '#f3f2ed', accent: '#235366', nodeStroke: '#23262b', clusterBg: '#f4f3ee', edgeLabelBg: '#fafaf8', textColor: '#1a1d20' },
  'dark-graphite': { bg: '#1b1d1e', surface: '#232629', accent: '#7ab3fa', nodeBg: '#26292d', nodeStroke: '#8b95a3', actorBg: '#272a2f', actorStroke: '#8b95a3', clusterBg: '#202327', textColor: '#f3f5f8', edgeLabelBg: '#1b1d1e' },
  charcoal: { bg: '#282c30', surface: '#30353a', accent: '#84bdf8', nodeBg: '#32373d', nodeStroke: '#8b96a3', actorBg: '#32373d', actorStroke: '#8b96a3', clusterBg: '#23272b', edgeLabelBg: '#282c30', textColor: '#eef1f4' },
  'solarized-dark': { bg: '#002b36', surface: '#073642', accent: '#39bdb4', nodeBg: '#073642', nodeStroke: '#739aa4', actorBg: '#073642', actorStroke: '#739aa4', clusterBg: '#04303b', clusterStroke: '#6f959f', edgeLabelBg: '#002b36', textColor: '#e6eef0' },
  dieci: { bg: '#0b0c0d', surface: '#15171a', accent: '#f686c0', nodeBg: '#181a1f', nodeStroke: '#848c99', actorBg: '#181a1f', actorStroke: '#848c99', clusterBg: '#121417', edgeLabelBg: '#0b0c0d', textColor: '#f3f4f6' },
  cobalt: { bg: '#132238', surface: '#1a2d48', accent: '#facc15', nodeBg: '#1c304d', nodeStroke: '#7b9bc4', actorBg: '#1c304d', actorStroke: '#7b9bc4', clusterBg: '#162840', clusterStroke: '#7b9bc4', edgeLabelBg: '#132238', textColor: '#eef3f9' },
  gotham: { bg: '#0f1419', surface: '#161e25', accent: '#42dc9f', nodeBg: '#182129', nodeStroke: '#8295a3', actorBg: '#182129', actorStroke: '#8295a3', clusterBg: '#121a21', edgeLabelBg: '#0f1419', textColor: '#e8eef2' },
  'sketch-dark': { bg: '#0b0c0e', surface: '#14161a', accent: '#8cc7dc', nodeBg: '#181b20', nodeStroke: '#8a929e', actorBg: '#181b20', actorStroke: '#8a929e', clusterBg: '#111317', edgeLabelBg: '#0b0c0e', textColor: '#f2f4f7' },
};

export function resolveMermaidPalette(theme: ThemeTokenSnapshot): MermaidPaletteSpec {
  const isDark = theme.colorScheme === 'dark';
  const base: MermaidPaletteSpec = isDark
    ? {
        id: theme.paletteId,
        scheme: 'dark',
        bg: theme.bg || '#1b1d1e',
        surface: theme.surface || '#232629',
        nodeBg: '#272b30',
        nodeAltBg: '#2e333a',
        nodeStroke: '#8b95a3',
        clusterBg: '#202327',
        clusterStroke: '#8b949e',
        edgeStroke: '#a6b0bd',
        edgeLabelBg: theme.bg || '#1b1d1e',
        textColor: theme.ink || '#f3f5f8',
        mutedText: theme.inkMuted || '#a8b0bc',
        accent: theme.accent || '#7ab3fa',
        morandiFills: DARK_MORANDI_FILLS,
        morandiStrokes: DARK_MORANDI_STROKES,
        actorBg: '#272a2f',
        actorStroke: '#8b95a3',
        signalColor: '#d8dfe9',
        noteBg: '#2d333b',
        noteStroke: '#939da8',
        activationBg: '#363f4c',
        activationStroke: '#8cb3de',
      }
    : {
        id: theme.paletteId,
        scheme: 'light',
        bg: theme.bg || '#ffffff',
        surface: theme.surface || '#f7f8fa',
        nodeBg: '#f2f5f8',
        nodeAltBg: '#ebf0ec',
        nodeStroke: '#383e46',
        clusterBg: '#f7f8fa',
        clusterStroke: '#64748b',
        edgeStroke: '#434b56',
        edgeLabelBg: '#ffffff',
        textColor: theme.ink || '#202124',
        mutedText: theme.inkMuted || '#52575e',
        accent: theme.accent || '#235366',
        morandiFills: LIGHT_MORANDI_FILLS,
        morandiStrokes: LIGHT_MORANDI_STROKES,
        actorBg: '#f3f5f7',
        actorStroke: '#47505c',
        signalColor: '#2c323b',
        noteBg: '#faf7e8',
        noteStroke: '#786d3b',
        activationBg: '#e4ecf3',
        activationStroke: '#4a6882',
      };
  const override = PALETTE_OVERRIDES[theme.paletteId];
  return override ? { ...base, ...override } : base;
}

export function getMermaidFontFamily(look: MermaidLook): string {
  if (look === 'handDrawn') {
    return '"Shantell Sans", "LXGW WenKai TC", "LXGW WenKai TC Fallback", "Kaiti SC", cursive, sans-serif';
  }
  return '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif';
}

export function buildMermaidThemeVariables(
  palette: MermaidPaletteSpec,
  look: MermaidLook,
): Record<string, string> {
  const fontFamily = getMermaidFontFamily(look);
  const isHand = look === 'handDrawn';
  return {
    darkMode: palette.scheme === 'dark' ? 'true' : 'false',
    background: palette.bg,
    fontFamily,
    fontSize: isHand ? '15px' : '14px',
    primaryColor: isHand ? palette.morandiFills[0]! : palette.nodeBg,
    primaryTextColor: palette.textColor,
    primaryBorderColor: isHand ? palette.morandiStrokes[0]! : palette.nodeStroke,
    secondaryColor: isHand ? palette.morandiFills[1]! : palette.nodeAltBg,
    secondaryTextColor: palette.textColor,
    secondaryBorderColor: isHand ? palette.morandiStrokes[1]! : palette.nodeStroke,
    tertiaryColor: isHand ? palette.morandiFills[2]! : palette.clusterBg,
    tertiaryTextColor: palette.textColor,
    tertiaryBorderColor: isHand ? palette.morandiStrokes[2]! : palette.clusterStroke,
    lineColor: palette.edgeStroke,
    textColor: palette.textColor,
    mainBkg: isHand ? palette.morandiFills[0]! : palette.nodeBg,
    nodeBorder: isHand ? palette.morandiStrokes[0]! : palette.nodeStroke,
    clusterBkg: palette.clusterBg,
    clusterBorder: palette.clusterStroke,
    defaultLinkColor: palette.edgeStroke,
    titleColor: palette.textColor,
    edgeLabelBackground: palette.edgeLabelBg,
    actorBkg: palette.actorBg,
    actorBorder: palette.actorStroke,
    actorTextColor: palette.textColor,
    actorLineColor: palette.clusterStroke,
    signalColor: palette.signalColor,
    signalTextColor: palette.textColor,
    labelBoxBkgColor: palette.surface,
    labelBoxBorderColor: palette.clusterStroke,
    labelTextColor: palette.textColor,
    loopTextColor: palette.textColor,
    noteBkgColor: palette.noteBg,
    noteTextColor: palette.textColor,
    noteBorderColor: palette.noteStroke,
    activationBkgColor: palette.activationBg,
    activationBorderColor: palette.activationStroke,
    sequenceNumberColor: palette.bg,
    sectionBkgColor: palette.clusterBg,
    altSectionBkgColor: palette.surface,
    gridColor: palette.clusterStroke,
    cScale0: palette.morandiFills[0]!,
    cScale1: palette.morandiFills[1]!,
    cScale2: palette.morandiFills[2]!,
    cScale3: palette.morandiFills[3]!,
    cScale4: palette.morandiFills[4]!,
    cScale5: palette.morandiFills[5]!,
  };
}

export function applyPaletteCssVars(palette: MermaidPaletteSpec, look: MermaidLook): void {
  const root = document.documentElement;
  root.dataset.scheme = palette.scheme;
  root.dataset.look = look;
  root.style.setProperty('--qm-bg', palette.bg);
  root.style.setProperty('--qm-surface', palette.surface);
  root.style.setProperty('--qm-ink', palette.textColor);
  root.style.setProperty('--qm-muted', palette.mutedText);
  root.style.setProperty('--qm-border', palette.clusterStroke);
  root.style.setProperty('--qm-accent', palette.accent);
  root.style.setProperty('--qm-edge-label-bg', palette.edgeLabelBg);
  root.style.setProperty('--qm-font', getMermaidFontFamily(look));
}

export function hasUserStyleDirectives(code: string): boolean {
  const trimmed = code.trimStart();
  const fmStart = /^---[ \t]*(?:\r\n|\r|\n)/.exec(trimmed);
  if (fmStart) {
    const rest = trimmed.slice(fmStart[0].length);
    const lines = rest.split(/\r\n|\r|\n/);
    let closed = false;
    let hasStyleKey = false;
    for (const line of lines) {
      if (/^---[ \t]*$/.test(line)) {
        closed = true;
        break;
      }
      if (/^[ \t]*(?:config|theme|themeVariables|themeCSS|look)[ \t]*:/.test(line)) {
        hasStyleKey = true;
      }
    }
    if (closed && hasStyleKey) return true;
  }
  return /(?:^[ \t]*(?:classDef|style)[ \t]+|^[ \t]*%%\{init\b)/m.test(code);
}
