/**
 * React context supplying `ElementHostController` from host apps (`Workbench`, `PopupDocWindow`,
 * `GuestEditor`, `GuestTagPortal`) into `@qipao/editor` widgets with safe zero-config defaults.
 */

import { createContext, useContext } from 'react';
import {
  AllowAllFreeEntitlementProvider,
  OFFICIAL_ELEMENT_MANIFESTS,
  type ElementHostController,
  type ThemeTokenSnapshot,
} from '@qipao/element-sdk';

export const DEFAULT_ENABLED_ELEMENTS: ReadonlySet<string> = new Set(
  OFFICIAL_ELEMENT_MANIFESTS.filter((m) => m.defaultEnabled).map((m) => m.id),
);

export const ElementHostContext = createContext<ElementHostController | null>(null);

export function useElementHost(): ElementHostController | null {
  return useContext(ElementHostContext);
}

export function isElementEnabledInHost(
  host: ElementHostController | null,
  elementId: string,
): boolean {
  const enabledSet = host?.enabledElements ?? DEFAULT_ENABLED_ELEMENTS;
  if (!enabledSet.has(elementId)) return false;
  const ent = host?.entitlements ?? AllowAllFreeEntitlementProvider;
  return ent.canUse(elementId, 'viewer').allowed;
}

export function captureThemeTokenSnapshot(params: {
  colorScheme?: 'dark' | 'light';
  themePalette?: string;
  editorStyle?: 'default' | 'sketch';
}): ThemeTokenSnapshot {
  const docEl = typeof document !== 'undefined' ? document.documentElement : null;
  const cs = typeof window !== 'undefined' && docEl ? getComputedStyle(docEl) : null;
  const colorScheme =
    params.colorScheme ?? (docEl?.dataset.theme === 'light' ? 'light' : 'dark');
  const paletteId =
    params.themePalette ??
    docEl?.dataset.palette ??
    (colorScheme === 'light' ? 'red-graphite' : 'dark-graphite');
  const editorStyle =
    params.editorStyle ??
    (docEl?.dataset.style === 'sketch' || paletteId.startsWith('sketch-') ? 'sketch' : 'default');
  const read = (token: string, fallback: string) => cs?.getPropertyValue(token).trim() || fallback;
  const isDark = colorScheme === 'dark';
  return {
    colorScheme,
    paletteId,
    editorStyle,
    bg: read('--app-bg', read('--qe-bg', isDark ? '#1b1d1e' : '#ffffff')),
    surface: read('--app-surface', read('--qe-surface', isDark ? '#232527' : '#f7f8fa')),
    ink: read('--app-ink', read('--qe-ink', isDark ? '#f0f1f3' : '#202124')),
    inkMuted: read('--app-muted', read('--qe-ink-muted', isDark ? '#989ea8' : '#5f6368')),
    accent: read('--app-accent', read('--qe-accent', isDark ? '#6aa8f8' : '#2563eb')),
    border: read('--app-border', read('--qe-border-strong', isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)')),
  };
}
