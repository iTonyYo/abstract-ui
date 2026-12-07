import preview from '#.storybook/preview';

import XyCenter from 'layouts/XyCenter';
import Stack from 'layouts/Stack';

import Circle from 'kits/Circle';

const meta = preview.meta({
  title: '布局/水平、垂直居中',
  component: XyCenter,
});

export const CenteredCircle = meta.story({
  name: '圆点处的小圆',
  render: () => (
    <Stack size="250px">
      <Circle size="250px" className="bg-test" />

      <XyCenter>
        <Circle size="128px" className="bg-test-2" />
      </XyCenter>
    </Stack>
  ),
});
