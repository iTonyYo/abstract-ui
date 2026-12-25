import { defineMain } from '@storybook/react-vite/node';

export default defineMain({
  stories: [
    '../src/**/*.mdx',
    '../src/**/*.stories.@(ts|tsx)',
    '../packages/*/src/**/*.stories.@(ts|tsx)',
  ],
  storySorts: [
    {
      order: [
        '指南',
        [
          '设计哲学与原子边界',
          '响应式与瀑布流几何',
          '交互克制与快捷键体系',
          '视觉材质、层级与动效',
          '*',
        ],
        '令牌',
        '范式',
        '组件',
        ['平铺面板', '*'],
        '布局',
        '气泡',
        '*',
      ],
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
