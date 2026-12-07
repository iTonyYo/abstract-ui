import preview from '#.storybook/preview';

import './Expanded2ColsLayout.css';

import Expanded2ColsLayout from './Expanded2ColsLayout';

const meta = preview.meta({
  title: '布局/X轴平铺两列布局',
  component: Expanded2ColsLayout,
  parameters: {
    layout: 'fullscreen',
  },
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <Expanded2ColsLayout
      split={0.68}
      className="expanded-two-cols-layout-stories"
    >
      <p className="bg-aquamarine" />
      <p className="bg-aqua" />
    </Expanded2ColsLayout>
  ),
});
