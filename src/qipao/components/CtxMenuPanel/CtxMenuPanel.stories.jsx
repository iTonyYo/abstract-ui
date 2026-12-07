import preview from '#.storybook/preview';

import CtxMenu from 'components/CtxMenu';

import CtxMenuPanel from './CtxMenuPanel';

const meta = preview.meta({
  title: '气泡/组件/右键面板',
  component: CtxMenuPanel,
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <CtxMenuPanel className="collection-context-menu">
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
    </CtxMenuPanel>
  ),
});
