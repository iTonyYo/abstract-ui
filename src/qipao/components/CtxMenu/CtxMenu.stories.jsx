import preview from '#.storybook/preview';

import ShrinkPanel from 'components/ShrinkPanel';

import CongruentGrid from 'layouts/CongruentGrid';

import CtxMenu from './CtxMenu';

const meta = preview.meta({
  title: '气泡/组件/右键面板按钮',
  component: CtxMenu,
});

export const SingleButton = meta.story({
  name: '右键按钮',
  render: () => <CtxMenu />,
});

export const GridButtons = meta.story({
  name: '使用网格组织的右键按钮',
  render: () => (
    <ShrinkPanel radius="6px" padding="15px" bgColor="#2D2F2F">
      <CongruentGrid
        width="210px"
        rowHeight="112px"
        columnWidth="70px"
        style={{ backgroundColor: '#2D2F2F' }}
      >
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
        <CtxMenu />
      </CongruentGrid>
    </ShrinkPanel>
  ),
});
