import preview from '#.storybook/preview';
import SimpleBar from 'simplebar-react';
import 'simplebar-react/dist/simplebar.min.css';

import ShrinkPanel from 'components/ShrinkPanel';
import CtxMenu from 'components/CtxMenu';

import CongruentGrid from 'layouts/CongruentGrid';

import RoundCornerShrinkMask from './RoundCornerShrinkMask';

const meta = preview.meta({
  title: '组件/圆角收缩遮罩',
  component: RoundCornerShrinkMask,
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <RoundCornerShrinkMask radius="6px" style={{ backgroundColor: '#2D2F2F' }}>
      <SimpleBar style={{ maxHeight: 384, width: 240 }}>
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
      </SimpleBar>
    </RoundCornerShrinkMask>
  ),
});
