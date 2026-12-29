import { expect } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { ModalDialog } from './ModalDialog.tsx';

const meta = preview.meta({
  title: '原子/ModalDialog',
  component: ModalDialog,
});

export const Default = meta.story({
  render: () => (
    <div className="p-[20px]">
      <ModalDialog aria-label="示例对话框">
        <div className="text-[15px] font-semibold text-aui-ink">
          确认执行操作
        </div>
        <div className="mt-[8px] text-[13px] leading-[1.5] text-aui-muted">
          支持 Default 与 Sketch 四态主题的非对称纸张圆角与阴影。
        </div>
      </ModalDialog>
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole('dialog', { name: '示例对话框' }),
    ).toBeVisible();
  },
});
