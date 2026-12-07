import preview from '#.storybook/preview';

import Image from 'kits/Image';

import CleanHref from './CleanHref';

// 无下划线的链接盒子
const meta = preview.meta({
  title: '组件/无痕迹的链接',
  component: CleanHref,
});

export const TextContent = meta.story({
  name: '文字内容',
  render: () => <CleanHref to="https://qipao.app">关于</CleanHref>,
});

export const BlockContent = meta.story({
  name: '块元素内容',
  render: () => (
    <CleanHref to="https://qipao.app">
      <div>返回</div>
    </CleanHref>
  ),
});

export const ImageContent = meta.story({
  name: '图片内容',
  render: () => (
    <CleanHref className="clearfix" to="https://qipao.app">
      <Image
        size="200px"
        src="https://picsum.photos/200"
        alt="示例"
        style={{ float: 'left' }}
      />
    </CleanHref>
  ),
});
