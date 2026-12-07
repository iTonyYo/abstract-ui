import { addons } from 'storybook/manager-api';
import { create } from 'storybook/theming/create';

const theme = create({
  base: 'dark',
  brandTitle: '气泡世界',
  brandImage: '/brand.svg',
  brandUrl: '/',
  brandTarget: '_self',
  appContentBg: '#1C1C1E',
  appPreviewBg: '#1C1C1E',
  fontBase:
    '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif',
  fontCode: 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace',
});

addons.setConfig({
  theme,
});
