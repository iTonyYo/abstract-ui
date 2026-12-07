import preview from '#.storybook/preview';

import LetItBePublicPiece from './LetItBePublicPiece';

const meta = preview.meta({
  title: '气泡/小零件/分享',
  component: LetItBePublicPiece,
  parameters: {
    layout: 'fullscreen',
  },
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <LetItBePublicPiece
      defaultPosition={{ x: 50, y: 40 }}
      positionInPieceOpenedHistory={0}
      collectionIndex={0}
      collections={[
        {
          userId: 'Sk7vBbOJG',
          collectionId: 'ry-JR0rm7',
          visibleType: 'public',
          title: '上海最优秀的 90 后 UI 设计师',
        },
        {
          userId: 'Sk7vBbOJGs',
          collectionId: 'ry-JR0rm7s',
          visibleType: 'private',
          title: '上海最优秀的 80 后 UI 设计师',
        },
      ]}
      host="http://qipao.app"
      closePieceLetItBePublic={() => {}}
      updateCollectionVisibleType={() => {}}
    />
  ),
});
