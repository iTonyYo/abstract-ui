import { definePreview } from '@storybook/react-vite';
import addonDocs from '@storybook/addon-docs';
import addonLinks from '@storybook/addon-links';

import '../src/index.css';

export default definePreview({
  addons: [addonDocs(), addonLinks()],
  parameters: {
    layout: 'fullscreen',
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
  },
});
