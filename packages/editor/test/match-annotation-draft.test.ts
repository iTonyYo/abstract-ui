import { describe, expect, test } from 'bun:test';
import { matchExistingAnnotationForDraft } from '../src/editor/dom/annotation-locator.ts';
import type { EditorAnnotation } from '../src/types.ts';

describe('matchExistingAnnotationForDraft', () => {
  test('prefers exact offset and blockKind match over duplicate excerpt text', () => {
    const annotations: EditorAnnotation[] = [
      {
        id: 'ann_first',
        docId: 'doc1',
        kind: 'text',
        excerpt: '重要结论',
        tags: ['first'],
        selectors: [
          {
            kind: 'text',
            startOffset: 10,
            endOffset: 14,
            exact: '重要结论',
            blockKind: 'paragraph',
          },
        ],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'ann_second',
        docId: 'doc1',
        kind: 'text',
        excerpt: '重要结论',
        tags: ['second'],
        selectors: [
          {
            kind: 'text',
            startOffset: 80,
            endOffset: 84,
            exact: '重要结论',
            blockKind: 'heading',
          },
        ],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ];

    const hit = matchExistingAnnotationForDraft(annotations, {
      kind: 'text',
      excerpt: '重要结论',
      selectors: [
        {
          kind: 'text',
          startOffset: 80,
          endOffset: 84,
          exact: '重要结论',
          blockKind: 'heading',
        },
      ],
    });
    expect(hit?.id).toBe('ann_second');
  });

  test('matches composite multi-block selections by offset overlap even when excerpt differs slightly', () => {
    const annotations: EditorAnnotation[] = [
      {
        id: 'ann_comp',
        docId: 'doc1',
        kind: 'composite',
        excerpt: 'Para A\nPara B',
        tags: ['comp'],
        selectors: [
          {
            kind: 'composite',
            startOffset: 20,
            endOffset: 60,
            exact: 'Para A\n\nPara B',
            blockKind: 'paragraph',
          },
        ],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ];

    const hit = matchExistingAnnotationForDraft(annotations, {
      kind: 'composite',
      excerpt: 'Para A Para B',
      selectors: [
        {
          kind: 'composite',
          startOffset: 20,
          endOffset: 58,
          exact: 'Para A\n\nPara',
          blockKind: 'paragraph',
        },
      ],
    });
    expect(hit?.id).toBe('ann_comp');
  });
});
