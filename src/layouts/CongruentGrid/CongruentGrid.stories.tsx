import preview from '#.storybook/preview';

import CongruentGrid from './CongruentGrid';
import DiyCell from './DiyCell';

const styleFill = { width: '100%', height: '100%' };
const demoEle = () => <div className="bg-test" style={styleFill} />;

const meta = preview.meta({
  title: '布局/全等网格',
  component: CongruentGrid,
});

export const Tiled = meta.story({
  name: '平铺',
  parameters: {
    layout: 'fullscreen',
  },
  render: () => (
    <CongruentGrid width="100%" rowHeight="112px" columnWidth="33.333333%">
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
    </CongruentGrid>
  ),
});

export const FixedWidth = meta.story({
  name: '固定宽度',
  render: () => (
    <CongruentGrid width="210px" rowHeight="112px" columnWidth="70px">
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
    </CongruentGrid>
  ),
});

export const CustomCell = meta.story({
  name: '自定义网格单元',
  render: () => (
    <CongruentGrid width="210px" rowHeight="112px" columnWidth="70px">
      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}

      <DiyCell style={{ position: 'relative', background: '#000' }} />

      {demoEle()}
      {demoEle()}
      {demoEle()}
      {demoEle()}
    </CongruentGrid>
  ),
});
