import preview from '#.storybook/preview';

import Circle from './Circle';

const meta = preview.meta({
  title: '组件/圆',
  component: Circle,
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <>
      <Circle size="50px" style={{ background: '#eaeaea' }} />
      <Circle size="150px" style={{ background: '#333' }} />
      <Circle size="350px" style={{ background: '#000' }} />
    </>
  ),
});
