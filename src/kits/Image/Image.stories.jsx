import preview from '#.storybook/preview';

import Image from './Image';

const meta = preview.meta({
  title: '组件/图片',
  component: Image,
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <Image src="https://picsum.photos/200" size="200px" alt="示例图片" />
  ),
});
