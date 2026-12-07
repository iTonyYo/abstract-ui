import type { ReactNode } from 'react';
import preview from '#.storybook/preview';

import Circle from 'kits/Circle';
import XyCenter from 'layouts/XyCenter';

import IconPublic from './IconPublic';
import IconClose from './IconClose';
import IconEdit from './IconEdit';
import SvgIcon from './SvgIcon';

function Box({ children }: { children: ReactNode }) {
  return (
    <Circle size="50px" style={{ position: 'relative', background: '#999' }}>
      <XyCenter>{children}</XyCenter>
    </Circle>
  );
}

const meta = preview.meta({
  title: '气泡/组件/矢量图标',
  component: SvgIcon,
});

export const PublicIcon = meta.story({
  name: '公开',
  render: () => (
    <Box>
      <IconPublic />
    </Box>
  ),
});

export const CloseIcon = meta.story({
  name: '关闭',
  render: () => (
    <Box>
      <IconClose size="12px" />
    </Box>
  ),
});

export const EditIcon = meta.story({
  name: '编辑',
  render: () => (
    <Box>
      <IconEdit size="12px" />
    </Box>
  ),
});
