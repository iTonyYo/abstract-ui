import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { FileDropzone } from '../src/index.ts';

afterEach(cleanup);

describe('@qipao/file-dropzone', () => {
  test('exposes dragover and disabled states cleanly', () => {
    const { getByRole } = render(
      <FileDropzone dragOver disabled>
        上传文件
      </FileDropzone>,
    );
    const btn = getByRole('button', { name: '上传文件' });
    expect(btn.getAttribute('data-dragover')).toBe('true');
    expect(btn.getAttribute('data-disabled')).toBe('true');
  });
});
