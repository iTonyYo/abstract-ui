import { useEffect } from 'react';
import { definePreview } from '@storybook/react-vite';
import addonDocs from '@storybook/addon-docs';
import { create } from 'storybook/theming/create';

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

export default definePreview({
  addons: [addonDocs()],
  decorators: [
    (Story, context) => {
      const bg = context.globals.backgrounds as { value?: string } | undefined;
      const isLight = bg?.value === 'light';

      useEffect(() => {
        const scheme = isLight ? 'light' : 'dark';
        const fg = isLight ? '#1D1D1F' : '#F5F5F7';
        document.documentElement.style.colorScheme = scheme;
        document.body.style.colorScheme = scheme;
        document.body.style.color = fg;
      }, [isLight]);

      return Story();
    },
  ],
  parameters: {
    layout: 'centered',
    backgrounds: {
      options: {
        // Apple HIG Dark / Light System Surface
        dark: { name: 'Dark', value: '#1C1C1E' },
        light: { name: 'Light', value: '#F5F5F7' },
      },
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
    backgrounds: { value: 'dark', grid: true },
  },
});
