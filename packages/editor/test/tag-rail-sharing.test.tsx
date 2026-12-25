import { describe, expect, test, afterEach } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import {
  buildPersonalDataTrie,
  EDITOR_SYS_TRIE_PATHS,
  encodeMySharesMountTriePath,
  encodeSharedMountTriePath,
  encodeSharedOwnerTriePath,
} from '@qipao/taxonomy';
import { TagTreeRail } from '../src/TagTreeRail.tsx';

afterEach(() => {
  cleanup();
});

describe('TagTreeRail sharing expansion, micro-badges, and role-based menus', () => {
  test('expands my-shares & shared subtrees, hides empty system nodes, renders displayLabel & share badges', () => {
    const trie = buildPersonalDataTrie({
      currentUserSub: 'me',
      ownerProfiles: {
        u_bob: { name: 'Bob', hint: 'b***@test.dev' },
      },
      incomingTagShares: [
        { ownerSub: 'u_bob', pathKey: '3d/工艺', displayPath: '3D/工艺', role: 'editor' },
      ],
      outgoingTagShares: [
        { pathKey: '3d', displayPath: '3D', isPublic: true },
        { pathKey: '工作', displayPath: '工作', hasCollabs: true },
      ],
      docs: [
        { id: 'd1', ownerId: 'me', tags: ['3D/工艺'] },
        { id: 'd2', ownerId: 'me', tags: ['工作'] },
        { id: 'd3', ownerId: 'u_bob', tags: ['3D/工艺/SLA'] },
      ],
    });

    const mountSharedPath = encodeSharedMountTriePath('u_bob', '3d/工艺', ['SLA']);
    const shareEvents: string[] = [];
    const settingsEvents: string[] = [];
    const stopEvents: string[] = [];
    const leaveEvents: string[] = [];
    const renameEvents: string[] = [];
    const deleteEvents: string[] = [];

    const { container, getByRole } = render(
      <TagTreeRail
        trie={trie}
        mode="unified"
        selectedTriePath={mountSharedPath}
        onSelectTriePath={() => {}}
        getNodeShareState={(path) => {
          if (path === '__tag__/3D') return 'direct-public';
          if (path === '__tag__/工作') return 'direct-collab';
          if (path === '__tag__/3D/工艺') return 'inherited';
          return null;
        }}
        onShareTag={(p) => shareEvents.push(p)}
        onShareSettings={(p) => settingsEvents.push(p)}
        onStopShare={(p) => stopEvents.push(p)}
        onLeaveShare={(p) => leaveEvents.push(p)}
        onRenameTag={(p) => renameEvents.push(p)}
        onDeleteTag={(p) => deleteEvents.push(p)}
      />,
    );

    // Ancestors of selected shared deep path auto-expanded with decoupled displayLabels
    expect(container.textContent).toContain('我的共享');
    expect(container.textContent).toContain('与我共享');
    expect(container.textContent).toContain('@Bob');
    expect(container.textContent).toContain('3D/工艺');

    // Share state badges rendered with exact data attributes
    expect(container.querySelector('[data-trie-path="__tag__/3D"] [data-share-state="direct-public"]')).not.toBeNull();
    expect(container.querySelector('[data-trie-path="__tag__/工作"] [data-share-state="direct-collab"]')).not.toBeNull();

    // 1) Personal tag context menu via right-click
    const userTagRow = container.querySelector('[data-trie-path="__tag__/3D"]')!;
    fireEvent.contextMenu(userTagRow);
    const userMenu = getByRole('menu');
    expect(userMenu.textContent).toContain('共享标签…');
    expect(userMenu.textContent).toContain('重命名标签');
    expect(userMenu.textContent).toContain('删除标签');
    fireEvent.click(getByRole('menuitem', { name: '共享标签…' }));
    expect(shareEvents).toEqual(['3D']);

    // 2) My-shares mount context menu (expand my-shares first)
    const mySharesRow = container.querySelector(`[data-trie-path="${EDITOR_SYS_TRIE_PATHS.MY_SHARES}"] .qe-tree-main`)!;
    fireEvent.click(mySharesRow);
    const myMountPath = encodeMySharesMountTriePath('3d');
    const myMountRow = container.querySelector(`[data-trie-path="${myMountPath}"]`)!;
    fireEvent.contextMenu(myMountRow);
    const myMenu = getByRole('menu');
    expect(myMenu.textContent).toContain('共享设置…');
    expect(myMenu.textContent).toContain('停止共享');
    expect(myMenu.textContent).not.toContain('重命名标签');
    expect(myMenu.textContent).not.toContain('删除标签');
    fireEvent.click(getByRole('menuitem', { name: '停止共享' }));
    expect(stopEvents).toEqual([myMountPath]);

    // 3) Shared-with-me mount context menu via Shift+F10 keyboard trigger
    const sharedOwnerBtn = container.querySelector(
      `[data-trie-path="${encodeSharedOwnerTriePath('u_bob')}"] .qe-tree-main`,
    )!;
    fireEvent.keyDown(sharedOwnerBtn, { key: 'F10', shiftKey: true });
    const sharedMenu = getByRole('menu');
    expect(sharedMenu.textContent).toContain('退出此共享');
    expect(sharedMenu.textContent).not.toContain('重命名标签');
    expect(sharedMenu.textContent).not.toContain('删除标签');
    fireEvent.click(getByRole('menuitem', { name: '退出此共享' }));
    expect(leaveEvents).toEqual([encodeSharedOwnerTriePath('u_bob')]);

    expect(settingsEvents).toEqual([]);
    expect(renameEvents).toEqual([]);
    expect(deleteEvents).toEqual([]);
  });

  test('hides my-shares and shared completely when empty even in split mode', () => {
    const trie = buildPersonalDataTrie({
      currentUserSub: 'me',
      docs: [{ id: 'd1', ownerId: 'me', tags: ['生活'] }],
    });
    const { container } = render(
      <TagTreeRail
        trie={trie}
        mode="split"
        selectedTriePath={EDITOR_SYS_TRIE_PATHS.ALL}
        onSelectTriePath={() => {}}
      />,
    );
    expect(container.querySelector(`[data-trie-path="${EDITOR_SYS_TRIE_PATHS.MY_SHARES}"]`)).toBeNull();
    expect(container.querySelector(`[data-trie-path="${EDITOR_SYS_TRIE_PATHS.SHARED}"]`)).toBeNull();
  });
});
