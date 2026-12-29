import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_THEME_ID,
  DEFAULT_VISUAL_THEME,
  listThemes,
  resolveTheme,
  SKETCH_DARK_THEME_ID,
  SKETCH_DARK_VISUAL_THEME,
  SKETCH_LIGHT_THEME_ID,
  SKETCH_LIGHT_VISUAL_THEME,
  SYSTEM_FONT_HAND,
  THEME_REGISTRY,
  themeToCssVariables,
} from '../src/index.ts';

describe('@qipao/theme-tokens', () => {
  test('registers official default, sketch-light, and sketch-dark themes', () => {
    expect(Object.keys(THEME_REGISTRY)).toEqual([
      DEFAULT_THEME_ID,
      SKETCH_LIGHT_THEME_ID,
      SKETCH_DARK_THEME_ID,
    ]);
    expect(listThemes()).toEqual([
      DEFAULT_VISUAL_THEME,
      SKETCH_LIGHT_VISUAL_THEME,
      SKETCH_DARK_VISUAL_THEME,
    ]);
    expect(resolveTheme('default')).toBe(DEFAULT_VISUAL_THEME);
    expect(resolveTheme('sketch-light')).toBe(SKETCH_LIGHT_VISUAL_THEME);
    expect(resolveTheme('sketch-dark')).toBe(SKETCH_DARK_VISUAL_THEME);
    expect(resolveTheme('unknown')).toBe(DEFAULT_VISUAL_THEME);
  });

  test('maps sketch theme tokens with exact palette values and system hand font fallback', () => {
    const lightVars = themeToCssVariables(SKETCH_LIGHT_VISUAL_THEME);
    expect(lightVars['--aui-surface-app']).toBe('#fafaf8');
    expect(lightVars['--aui-surface-elevated']).toBe('#ffffff');
    expect(lightVars['--aui-accent-primary']).toBe('#2b647a');
    expect(lightVars['--aui-cta-bg']).toBe('#1e2226');
    expect(lightVars['--aui-font-hand']).toBe(SYSTEM_FONT_HAND);
    expect(lightVars['--aui-font-hand']).not.toContain('--font-hand-latin');

    const darkVars = themeToCssVariables(SKETCH_DARK_VISUAL_THEME);
    expect(darkVars['--aui-surface-app']).toBe('#0b0c0e');
    expect(darkVars['--aui-surface-elevated']).toBe('#16181c');
    expect(darkVars['--aui-accent-primary']).toBe('#7ebcd4');
    expect(darkVars['--aui-cta-bg']).toBe('#f1f3f6');
    expect(darkVars['--aui-radius-button']).toBe(
      '14px 10px 15px 11px / 11px 14px 10px 13px',
    );
  });

  test('CSS presets expose @custom-variant sketch and zero circular --app- references', async () => {
    const themesCss = await Bun.file(
      new URL('../src/themes.css', import.meta.url),
    ).text();
    const tailwindCss = await Bun.file(
      new URL('../src/tailwind.css', import.meta.url),
    ).text();

    expect(themesCss).not.toContain('--app-');
    expect(themesCss).not.toContain('--font-hand-latin');
    expect(themesCss).toContain("[data-aui-theme='sketch-light']");
    expect(themesCss).toContain("[data-aui-theme='sketch-dark']");
    expect(tailwindCss).toContain('@custom-variant light');
    expect(tailwindCss).toContain('@custom-variant sketch');
    expect(tailwindCss).toContain('@theme inline');
    expect(tailwindCss).not.toContain('--app-');
  });
});
