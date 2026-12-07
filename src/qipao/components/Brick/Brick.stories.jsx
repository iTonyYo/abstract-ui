import preview from '#.storybook/preview';

import Brick from './Brick';
import collections from './collections';

import './Brick.css';
import './Demo.css';

const meta = preview.meta({
  title: '气泡/组件/砖块',
  component: Brick,
});

export const Full = meta.story({
  name: '完整',
  render: () => (
    <Brick
      data={collections[0]}
      className="brick-demo"
      onClick={(e) => {
        console.log(e);
      }}
      onContextMenu={(e) => {
        console.log(e);
      }}
    />
  ),
});

export const NoTitle = meta.story({
  name: '无标题',
  render: () => <Brick data={collections[1]} className="brick-demo" />,
});

export const NoCover = meta.story({
  name: '无封面',
  render: () => <Brick data={collections[2]} className="brick-demo" />,
});

export const NoDescription = meta.story({
  name: '无描述',
  render: () => <Brick data={collections[3]} className="brick-demo" />,
});

export const OnlyTitle = meta.story({
  name: '只有标题',
  render: () => <Brick data={collections[4]} className="brick-demo" />,
});

export const OnlyCover = meta.story({
  name: '只有封面',
  render: () => <Brick data={collections[5]} className="brick-demo" />,
});

export const OnlyDescription = meta.story({
  name: '只有描述',
  render: () => <Brick data={collections[6]} className="brick-demo" />,
});
