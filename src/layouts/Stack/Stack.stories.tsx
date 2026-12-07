import preview from '#.storybook/preview';

import Stack from 'layouts/Stack';
import Circle from 'kits/Circle';

const meta = preview.meta({
  title: '布局/层叠',
  component: Stack,
});

export const TwoCircles = meta.story({
  name: '两层圆',
  render: () => (
    <div className="clearfix">
      <Circle size="250px" className="left bg-test" />
      <Circle size="250px" className="left bg-test-2" />

      <Stack size="250px" className="left">
        <Circle size="250px" className="bg-test" />
        <Circle size="250px" className="bg-test-2" />
      </Stack>
    </div>
  ),
});
