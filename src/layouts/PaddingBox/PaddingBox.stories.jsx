import preview from '#.storybook/preview';

import PaddingBox from './PaddingBox';

const meta = preview.meta({
  title: '布局/内边距盒子',
  component: PaddingBox,
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <PaddingBox padding="18px 56px" style={{ backgroundColor: '#eaeaea' }}>
      当外在的发展同内在的发展不能持衡时，加速的更多是外在事物单方面的累积，而非内外结合的产物。这边会导致逐物的问题。逐物时根本没法儿产生真正的效率，后果通常是：累死自己、耗尽资源、乌龙、迷惑于表象、失败。
    </PaddingBox>
  ),
});
