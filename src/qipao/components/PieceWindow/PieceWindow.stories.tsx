import preview from '#.storybook/preview';

import PieceWindow from './PieceWindow';

const meta = preview.meta({
  title: '气泡/组件/小零件窗体',
  component: PieceWindow,
  parameters: {
    layout: 'fullscreen',
  },
});

export const FixedSizeWindow = meta.story({
  name: '宽高固定的小零件窗口',
  render: () => (
    <PieceWindow
      w="280px"
      h="280px"
      name="小零件"
      defaultPosition={{ x: 50, y: 40 }}
      onClose={() => {
        console.log('close');
      }}
    />
  ),
});
