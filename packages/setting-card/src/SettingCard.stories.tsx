import { expect } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { SettingCard, SettingRow } from './SettingCard.tsx';

const meta = preview.meta({
  title: '原子/SettingCard',
  component: SettingCard,
});

export const GroupedRows = meta.story({
  render: () => (
    <div className="box-border w-full max-w-[420px] p-[20px]">
      <SettingCard>
        <SettingRow>
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-medium text-aui-ink">
              启用零知识加密
            </div>
            <div className="text-[12px] text-aui-muted">
              正文与附件均在端侧完成加解密
            </div>
          </div>
          <span className="text-[12px] text-aui-accent">已开启</span>
        </SettingRow>
        <SettingRow orientation="column">
          <div className="text-[13.5px] font-medium text-aui-ink">
            默认导出格式
          </div>
          <div className="text-[12px] text-aui-muted">
            用于白板与图表高清导图
          </div>
        </SettingRow>
      </SettingCard>
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText('启用零知识加密')).toBeVisible();
    await expect(canvas.getByText('默认导出格式')).toBeVisible();
  },
});
