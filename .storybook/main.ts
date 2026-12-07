import { defineMain } from '@storybook/react-vite/node';

export default defineMain({
  stories: ['../src/**/*.stories.@(ts|tsx)'],
  storySorts: [
    {
      order: ['组件', ['平铺面板', '*'], '布局', '气泡', '*'],
    },
  ],
  staticDirs: ['../public'],
  addons: ['@storybook/addon-docs'],
  features: {
    menuOnboardingChecklist: false,
    sidebarOnboardingChecklist: false,
  },
  framework: {
    name: '@storybook/react-vite',
    options: {},
  },
  core: {
    disableTelemetry: true,
  },
  viteFinal(viteConfig) {
    return {
      ...viteConfig,
      build: {
        ...viteConfig.build,
        chunkSizeWarningLimit: 2500,
      },
    };
  },
});
