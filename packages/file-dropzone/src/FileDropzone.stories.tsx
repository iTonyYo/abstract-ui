import { expect } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { FileDropzone } from './FileDropzone.tsx';

const meta = preview.meta({
  title: '原子/FileDropzone',
  component: FileDropzone,
});

export const States = meta.story({
  render: () => (
    <div className="flex w-[360px] flex-col gap-[12px] p-[20px]">
      <FileDropzone>
        <span className="text-[13px] font-medium text-aui-ink">
          点击或拖拽 .bear / .md 文件到此处
        </span>
        <span className="text-[11.5px] text-aui-muted">
          全部文件在本地解密并导入
        </span>
      </FileDropzone>
      <FileDropzone dragOver>
        <span className="text-[13px] font-medium text-aui-accent">
          松开以开始导入
        </span>
      </FileDropzone>
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText('松开以开始导入')).toBeVisible();
  },
});
