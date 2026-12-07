import preview from '#.storybook/preview';

import TiledPanel from './TiledPanel';

const meta = preview.meta({
  title: '组件/平铺面板',
  component: TiledPanel,
  parameters: {
    layout: 'fullscreen',
  },
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <TiledPanel
      className="bg-test-fill-radial-gradient"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
      }}
    />
  ),
});
