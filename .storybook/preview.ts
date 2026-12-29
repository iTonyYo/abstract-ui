import { useEffect } from 'react';
import { definePreview } from '@storybook/react-vite';
import addonDocs from '@storybook/addon-docs';
import { create } from 'storybook/theming/create';

import './tailwind.css';
import '../src/index.css';
import './docs.css';

const docsTheme = create({
  base: 'dark',
  appBg: '#1C1C1E',
  appContentBg: '#1C1C1E',
  appPreviewBg: '#1C1C1E',
  textColor: '#E7E7E7',
  textInverseColor: '#1C1C1E',
  barBg: '#252728',
  barTextColor: '#A1A2A2',
  fontBase:
    '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif',
  fontCode: 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace',
});

type PreviewThemeKey =
  'default-dark' | 'default-light' | 'sketch-dark' | 'sketch-light';

const THEME_META: Record<
  PreviewThemeKey,
  {
    auiTheme: string;
    auiStyle: 'default' | 'sketch';
    scheme: 'dark' | 'light';
    bg: string;
  }
> = {
  'default-dark': {
    auiTheme: 'default',
    auiStyle: 'default',
    scheme: 'dark',
    bg: '#1c1c1e',
  },
  'default-light': {
    auiTheme: 'default',
    auiStyle: 'default',
    scheme: 'light',
    bg: '#f5f5f7',
  },
  'sketch-dark': {
    auiTheme: 'sketch-dark',
    auiStyle: 'sketch',
    scheme: 'dark',
    bg: '#0b0c0e',
  },
  'sketch-light': {
    auiTheme: 'sketch-light',
    auiStyle: 'sketch',
    scheme: 'light',
    bg: '#fafaf8',
  },
};

export default definePreview({
  addons: [addonDocs()],
  globalTypes: {
    theme: {
      description: 'Global Abstract UI visual theme',
      toolbar: {
        title: 'Theme',
        icon: 'paintbrush',
        items: [
          { value: 'default-dark', title: 'Default Dark' },
          { value: 'default-light', title: 'Default Light' },
          { value: 'sketch-dark', title: 'Sketch Dark' },
          { value: 'sketch-light', title: 'Sketch Light' },
        ],
        dynamicTitle: true,
      },
    },
  },
  decorators: [
    (Story, context) => {
      const selected = context.globals.theme as PreviewThemeKey | undefined;
      const bg = context.globals.backgrounds as { value?: string } | undefined;
      const fallbackKey: PreviewThemeKey =
        bg?.value === 'light' ? 'default-light' : 'default-dark';
      const themeKey =
        selected && selected in THEME_META ? selected : fallbackKey;
      const meta = THEME_META[themeKey];

      useEffect(() => {
        const root = document.documentElement;
        root.dataset.auiTheme = meta.auiTheme;
        root.dataset.auiStyle = meta.auiStyle;
        root.dataset.auiScheme = meta.scheme;
        root.dataset.theme = meta.scheme;
        root.style.colorScheme = meta.scheme;
        document.body.style.colorScheme = meta.scheme;
        document.body.style.color = 'var(--aui-text-primary)';
        document.body.style.background = meta.bg;
      }, [meta]);

      return Story();
    },
  ],
  parameters: {
    layout: 'centered',
    backgrounds: {
      disable: true,
    },
    controls: {
      expanded: true,
      matchers: {
        color: /(background|color|bgColor)$/i,
        date: /Date$/i,
      },
    },
    docs: {
      theme: docsTheme,
      codePanel: true,
    },
  },
  initialGlobals: {
    theme: 'default-dark',
  },
});
