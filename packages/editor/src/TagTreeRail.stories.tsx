import { useState } from 'react';
import { expect, fn } from 'storybook/test';
import { buildPersonalDataTrie, EDITOR_SYS_TRIE_PATHS } from '@qipao/taxonomy';
import preview from '../../../.storybook/preview';
import { TagTreeRail } from './TagTreeRail.tsx';
import './editor.css';

const SAMPLE_TRIE = buildPersonalDataTrie({
  persistedTagPaths: ['工作/产品设计/规范'],
  docs: [
    { id: '1', tags: ['工作/产品设计', 'project plan'], pinned: true },
    { id: '2', tags: ['生活/阅读'], shared: true },
    { id: '3', tags: [] },
    { id: '4', tags: ['归档笔记'], archived: true },
    { id: '5', tags: ['旧草稿'], trashed: true },
  ],
});

const meta = preview.meta({
  component: TagTreeRail,
  args: {
    trie: SAMPLE_TRIE,
    selectedTriePath: EDITOR_SYS_TRIE_PATHS.ALL,
    onSelectTriePath: fn(),
    onRenameTag: fn(),
    onDeleteTag: fn(),
  },
});

export const Default = meta.story({
  render: (args) => {
    const [selected, setSelected] = useState(args.selectedTriePath);
    return (
      <div style={{ height: 520, display: 'flex', background: '#16171a' }}>
        <TagTreeRail
          {...args}
          selectedTriePath={selected}
          onSelectTriePath={(path) => {
            setSelected(path);
            args.onSelectTriePath(path);
          }}
        />
      </div>
    );
  },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByText('与我共享'));
    await expect(args.onSelectTriePath).toHaveBeenCalledWith(EDITOR_SYS_TRIE_PATHS.SHARED);
  },
});
