import preview from '#.storybook/preview';

import ImageHref from './ImageHref';

import './ImageHref.stories.css';

const meta = preview.meta({
  title: '组件/图片链接',
  component: ImageHref,
});

export const ImageLink = meta.story({
  name: '图片',
  render: () => (
    <ImageHref
      src="https://picsum.photos/200"
      to="https://qipao.app"
      size="200px"
      className="image-href-demo"
    />
  ),
});
