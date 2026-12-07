import preview from '#.storybook/preview';

import EditCollectionPiece from './EditCollectionPiece';

let timeoutMockDataFetching: ReturnType<typeof setTimeout> | null = null;
let timeoutHideAlert: ReturnType<typeof setTimeout> | null = null;

const meta = preview.meta({
  title: '气泡/小零件/编辑清单',
  component: EditCollectionPiece,
  parameters: {
    layout: 'fullscreen',
  },
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <EditCollectionPiece
      positionInPieceOpenedHistory={0}
      defaultPosition={{ x: 50, y: 40 }}
      collectionIndex={0}
      collections={[
        {
          userId: 'Sk7vBbOJG',
          collectionId: 'ry-JR0rm7',
          visibleType: 'public',
          title: 'C / C++ 开发环境',
          description:
            '也许一份 20 多块钱的黄焖鸡可以让你情不自禁取代原本 100 多块钱吃呷浦呷浦的开销，满足食欲的同时你也省下了几十块钱，何乐不为呢？',
        },
      ]}
      remoteSave={({ type, content, alertSaved }) => {
        if (timeoutMockDataFetching !== null) {
          clearTimeout(timeoutMockDataFetching);
        }
        if (timeoutHideAlert !== null) {
          clearTimeout(timeoutHideAlert);
        }
        console.log(`\`${type}\` 已修改，正在保存。最新：${content}。`);

        timeoutMockDataFetching = setTimeout(() => {
          alertSaved(true);

          timeoutHideAlert = setTimeout(() => {
            alertSaved(false);
          }, 1000);
        }, 1000);
      }}
      closePieceLetItBePublic={() => {}}
    />
  ),
});
