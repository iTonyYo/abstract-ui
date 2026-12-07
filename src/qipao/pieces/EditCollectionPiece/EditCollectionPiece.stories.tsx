import preview from '#.storybook/preview';
import { expect, fn, waitFor } from 'storybook/test';

import EditCollectionPiece, {
  type RemoteSavePayload,
} from './EditCollectionPiece';

const meta = preview.meta({
  title: '气泡/小零件/编辑清单',
  component: EditCollectionPiece,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    positionInPieceOpenedHistory: {
      name: '打开历史序号',
      control: 'number',
    },
    defaultPosition: {
      name: '窗口初始坐标',
      control: 'object',
    },
    collectionIndex: {
      name: '当前清单索引',
      control: { type: 'number', min: 0 },
    },
    collections: {
      name: '清单数据集',
      control: 'object',
    },
    remoteSave: {
      description: '输入防抖 400ms 后触发远程保存',
      table: { category: '事件' },
    },
    closePieceLetItBePublic: {
      description: '点击关闭按钮时触发',
      table: { category: '事件' },
    },
  },
  args: {
    positionInPieceOpenedHistory: 0,
    defaultPosition: { x: 50, y: 40 },
    collectionIndex: 0,
    collections: [
      {
        userId: 'Sk7vBbOJG',
        collectionId: 'ry-JR0rm7',
        visibleType: 'public',
        title: 'C / C++ 开发环境',
        description:
          '也许一份 20 多块钱的黄焖鸡可以让你情不自禁取代原本 100 多块钱吃呷浦呷浦的开销，满足食欲的同时你也省下了几十块钱，何乐不为呢？',
      },
    ],
    remoteSave: fn(({ alertSaved }: RemoteSavePayload) => {
      alertSaved(true);
    }),
    closePieceLetItBePublic: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  play: async ({ canvas }) => {
    const titleInput = canvas.getByPlaceholderText('标题');
    await expect(titleInput).toHaveValue('C / C++ 开发环境');
  },
});

export const AutoSaveDemo = meta.story({
  name: '交互演示：防抖自动保存',
  play: async ({ canvas, args, userEvent }) => {
    const titleInput = canvas.getByPlaceholderText('标题');
    await expect(titleInput).toHaveValue('C / C++ 开发环境');

    await userEvent.type(titleInput, ' 2026');
    await waitFor(
      async () => {
        await expect(args.remoteSave).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'title',
            content: 'C / C++ 开发环境 2026',
          }),
        );
      },
      { timeout: 1500 },
    );
    await expect(canvas.getByText('自动保存成功')).not.toHaveClass('hide');
  },
});
