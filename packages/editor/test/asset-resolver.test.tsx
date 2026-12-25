import { describe, expect, test } from 'bun:test';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { isSafeLiveUrl } from '@qipao/markdown';
import { MarkdownEditor } from '../src/MarkdownEditor.tsx';

describe('@qipao/editor resolveAssetUrl fallback (no Service Worker)', () => {
  test('keeps isSafeLiveUrl rejecting blob: while resolving DOM image, video, and PDF URLs cleanly', async () => {
    expect(isSafeLiveUrl('blob:https://editor.qipao.world/abc')).toBe(false);
    expect(isSafeLiveUrl('/api/uploads/files/testkey1234.png')).toBe(true);

    const revoked: string[] = [];
    const calls: string[] = [];
    const downloaded: Array<{ url: string; name: string }> = [];

    const md = [
      '# E2EE Fallback',
      '',
      '![secret photo](/api/uploads/files/imgkey123456.png)',
      '',
      '![secret video](/api/uploads/files/vidkey123456.mp4)',
      '',
      '[report.pdf](/api/uploads/files/pdfkey123456.pdf)<!-- {"embed":"true","preview":"true"} -->',
    ].join('\n');

    const { container, unmount } = render(
      <MarkdownEditor
        value={md}
        onChange={() => {}}
        readOnly
        resolveAssetUrl={async (canonicalUrl) => {
          calls.push(canonicalUrl);
          const blobUrl = `blob:https://editor.qipao.world/${canonicalUrl.split('/').pop()}`;
          return {
            url: blobUrl,
            revoke: () => revoked.push(blobUrl),
          };
        }}
        onDownloadAsset={(url, fileName) => {
          downloaded.push({ url, name: fileName });
        }}
      />,
    );

    await waitFor(() => {
      const img = container.querySelector('img.qe-image-el') as HTMLImageElement | null;
      const vid = container.querySelector('video.qe-video-el') as HTMLVideoElement | null;
      const obj = container.querySelector('object.qe-attachment-pdf') as HTMLObjectElement | null;
      expect(img?.getAttribute('src')).toBe('blob:https://editor.qipao.world/imgkey123456.png');
      expect(vid?.getAttribute('src')).toBe('blob:https://editor.qipao.world/vidkey123456.mp4');
      expect(obj?.getAttribute('data')).toBe('blob:https://editor.qipao.world/pdfkey123456.pdf');
    });

    const dlBtn = container.querySelector('[data-md-attachment-download]') as HTMLAnchorElement;
    fireEvent.click(dlBtn);
    expect(downloaded).toEqual([
      { url: '/api/uploads/files/pdfkey123456.pdf', name: 'report.pdf' },
    ]);

    unmount();
    expect(revoked).toContain('blob:https://editor.qipao.world/imgkey123456.png');
    expect(revoked).toContain('blob:https://editor.qipao.world/vidkey123456.mp4');
    expect(revoked).toContain('blob:https://editor.qipao.world/pdfkey123456.pdf');
    expect(calls.length).toBeGreaterThanOrEqual(3);
  });
});
