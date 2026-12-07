import type { ReactNode } from 'react';
import preview from '#.storybook/preview';

import Circle from 'kits/Circle';
import XyCenter from 'layouts/XyCenter';

import BitmapIcon from './BitmapIcon';

import icon from './icon.png';
import icon2x from './icon@2x.png';

function Box({ children }: { children: ReactNode }) {
  return (
    <Circle size="50px" style={{ position: 'relative', background: '#363636' }}>
      <XyCenter>{children}</XyCenter>
    </Circle>
  );
}

const meta = preview.meta({
  title: '气泡/组件/位图图标',
  component: BitmapIcon,
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <Box>
      <BitmapIcon size="28px 22px" src={icon} xsrc={icon2x} />
    </Box>
  ),
});
