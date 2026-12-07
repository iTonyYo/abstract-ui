import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';

import LetItBePublicPiece, {
  type UpdateCollectionVisibleTypePayload,
} from './LetItBePublicPiece';

const meta = preview.meta({
  title: '气泡/小零件/分享',
  component: LetItBePublicPiece,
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
      control: { type: 'range', min: 0, max: 1, step: 1 },
    },
    collections: {
      name: '可分享清单列表',
      control: 'object',
    },
    host: {
      name: '分享域名',
      control: 'text',
    },
    code: {
      name: '默认访问码',
      control: 'text',
    },
    closePieceLetItBePublic: {
      description: '点击关闭按钮时触发',
      table: { category: '事件' },
    },
    updateCollectionVisibleType: {
      description: '切换访问权限时触发',
      table: { category: '事件' },
    },
  },
  args: {
    defaultPosition: { x: 50, y: 40 },
    positionInPieceOpenedHistory: 0,
    collectionIndex: 0,
    collections: [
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
    ],
    host: 'http://qipao.app',
    code: '',
    closePieceLetItBePublic: fn(),
    updateCollectionVisibleType: fn(
      ({ cb }: UpdateCollectionVisibleTypePayload) => {
        cb?.();
      },
    ),
  },
});

export const Default = meta.story({
  name: '默认',
  play: async ({ canvas, args, userEvent }) => {
    const privateChoice = canvas.getByText('私密');
    await userEvent.click(privateChoice);
    await expect(args.updateCollectionVisibleType).toHaveBeenCalledWith(
      expect.objectContaining({
        modificationDetails: { visibleType: 'private' },
      }),
    );

    const publicChoice = canvas.getByText('公开');
    await userEvent.click(publicChoice);
    await expect(args.updateCollectionVisibleType).toHaveBeenCalledWith(
      expect.objectContaining({
        modificationDetails: { visibleType: 'public' },
      }),
    );
  },
});
