import { useEffect } from 'react';
import { definePreview } from '@storybook/react-vite';
import addonDocs from '@storybook/addon-docs';
import addonLinks from '@storybook/addon-links';

import '../src/index.css';

export default definePreview({
  addons: [addonDocs(), addonLinks()],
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
      codePanel: true,
    },
  },
  initialGlobals: {
    backgrounds: { value: 'dark', grid: true },
  },
});
