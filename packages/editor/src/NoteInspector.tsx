import { useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { splitMarkdownBlocks, stripMarkdownLinksAndImages } from '@qipao/markdown';

export type NoteInspectorTab = 'stats' | 'outline' | 'backlinks';

export interface NoteInspectorStats {
  words: number;
  chars: number;
  paragraphs: number;
  readingMinutes: number;
}

export interface NoteOutlineHeading {
  blockIndex: number;
  level: number;
  text: string;
}

export interface NoteInspectorBacklink {
  id: string;
  title: string;
  excerpt?: string;
}

export interface NoteInspectorProps {
  markdown: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  backlinks?: ReadonlyArray<NoteInspectorBacklink>;
  activeTab?: NoteInspectorTab;
  onTabChange?: (tab: NoteInspectorTab) => void;
  onSelectHeading?: (blockIndex: number) => void;
  onSelectBacklink?: (
    docId: string,
    meta?: { inPopup?: boolean; anchor?: Element | null },
  ) => void;
}

const CJK_CHAR_RE = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g;
const LATIN_WORD_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;

function stripHtmlCommentsLinear(input: string): string {
  if (!input.includes('<!--')) return input;
  let out = '';
  let emitted = 0;
  let pos = 0;
  while (pos < input.length) {
    const s = input.indexOf('<!--', pos);
    if (s < 0) break;
    let eEnd = -1;
    if (input.startsWith('<!-->', s)) eEnd = s + 5;
    else if (input.startsWith('<!--->', s)) eEnd = s + 6;
    else {
      const e = input.indexOf('-->', s + 4);
      if (e >= 0) eEnd = e + 3;
    }
    if (eEnd < 0) break;
    out += input.slice(emitted, s);
    emitted = eEnd;
    pos = emitted;
  }
  return emitted === 0 ? input : out + input.slice(emitted);
}

function stripDelimitedLinear(input: string, open: string, close: string): string {
  if (!input.includes(open)) return input;
  let out = '';
  let emitted = 0;
  let pos = 0;
  while (pos < input.length) {
    const s = input.indexOf(open, pos);
    if (s < 0) break;
    const e = input.indexOf(close, s + open.length);
    if (e < 0) break;
    out += input.slice(emitted, s);
    emitted = e + close.length;
    pos = emitted;
  }
  return emitted === 0 ? input : out + input.slice(emitted);
}

function unwrapWikiLinksLinear(input: string): string {
  if (!input.includes('[[')) return input;
  let out = '';
  let emitted = 0;
  let pos = 0;
  let cachedClose = -1;
  while (pos < input.length) {
    const s = input.indexOf('[[', pos);
    if (s < 0) break;
    if (cachedClose < s + 2) {
      cachedClose = input.indexOf(']]', s + 2);
      if (cachedClose < 0) break;
    }
    const e = cachedClose;
    const nextOpen = input.indexOf('[[', s + 2);
    if (nextOpen >= 0 && nextOpen < e) {
      pos = nextOpen;
      continue;
    }
    let inner = input.slice(s + 2, e);
    if (inner.startsWith('id:')) {
      const idPipe = inner.indexOf('|');
      if (idPipe >= 0) inner = inner.slice(idPipe + 1);
    }
    const labelPipe = inner.indexOf('|');
    const display = labelPipe >= 0 ? inner.slice(labelPipe + 1) : inner;
    out += input.slice(emitted, s) + display;
    emitted = e + 2;
    pos = emitted;
  }
  return emitted === 0 ? input : out + input.slice(emitted);
}

/** Compute Bear-style accurate word, character, paragraph, and reading-time statistics. */
export function computeNoteStats(markdown: string): NoteInspectorStats {
  const cleaned = unwrapWikiLinksLinear(
    stripMarkdownLinksAndImages(
      stripDelimitedLinear(stripHtmlCommentsLinear(markdown), '```whiteboard', '```'),
      { formatImage: () => '' },
    ),
  );

  const withoutSyntax = cleaned
    .replace(/^#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*(?:[-*+][ \t]+\[[ xX]\]|[-*+]|\d+[.)]|>)[ \t]*/gm, '')
    .replace(/(\*\*|__|~~|==|`|\*|~)/g, '');

  const cjkMatches = withoutSyntax.match(CJK_CHAR_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const withoutCjk = withoutSyntax.replace(CJK_CHAR_RE, ' ');
  const latinMatches = withoutCjk.match(LATIN_WORD_RE);
  const latinCount = latinMatches ? latinMatches.length : 0;
  const words = cjkCount + latinCount;
  const chars = withoutSyntax.replace(/\r?\n/g, '').trim().length;

  const blocks = splitMarkdownBlocks(markdown);
  let paragraphs = 0;
  for (const b of blocks) {
    if (b.type === 'comment' || b.type === 'hr') continue;
    if (b.raw.trim().length > 0) paragraphs += 1;
  }

  return {
    words,
    chars,
    paragraphs,
    readingMinutes: words === 0 ? 0 : Math.max(1, Math.ceil(words / 300)),
  };
}

/** Extract H1–H6 headings with block indices for instant outline scrolling. */
export function extractNoteOutline(markdown: string): NoteOutlineHeading[] {
  const blocks = splitMarkdownBlocks(markdown);
  const headings: NoteOutlineHeading[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i]!;
    if (b.type !== 'heading') continue;
    const m = /^(#{1,6})\s+([\s\S]*)$/.exec(b.raw);
    if (!m) continue;
    const text = stripHtmlCommentsLinear(m[2]!)
      .replace(/(\*\*|__|~~|==|`|\*|~)/g, '')
      .trim();
    if (!text) continue;
    headings.push({
      blockIndex: i,
      level: m[1]!.length,
      text,
    });
  }
  return headings;
}

function formatZhDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const h = d.getHours();
  const min = String(d.getMinutes()).padStart(2, '0');
  const period = h < 12 ? '上午' : '下午';
  return `${y}年${m}月${day}日 ${period}${String(h).padStart(2, '0')}:${min}`;
}

export function NoteInspector({
  markdown,
  createdAt,
  updatedAt,
  backlinks = [],
  activeTab: controlledTab,
  onTabChange,
  onSelectHeading,
  onSelectBacklink,
}: NoteInspectorProps) {
  const [innerTab, setInnerTab] = useState<NoteInspectorTab>('stats');
  const tab = controlledTab ?? innerTab;
  const setTab = (next: NoteInspectorTab) => {
    if (controlledTab === undefined) setInnerTab(next);
    onTabChange?.(next);
  };

  const stats = useMemo(() => computeNoteStats(markdown), [markdown]);
  const outline = useMemo(() => extractNoteOutline(markdown), [markdown]);

  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tabOrder: ReadonlyArray<NoteInspectorTab> = ['stats', 'outline', 'backlinks'];
  const activeIndex = tab === 'stats' ? 0 : tab === 'outline' ? 1 : 2;

  const handleTabListKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing || ev.keyCode === 229) return;
    const isRtl =
      typeof window !== 'undefined' &&
      window.getComputedStyle(ev.currentTarget).direction === 'rtl';
    let nextIdx = -1;
    if (ev.key === 'ArrowRight') {
      nextIdx = (activeIndex + (isRtl ? -1 : 1) + tabOrder.length) % tabOrder.length;
    } else if (ev.key === 'ArrowLeft') {
      nextIdx = (activeIndex + (isRtl ? 1 : -1) + tabOrder.length) % tabOrder.length;
    } else if (ev.key === 'Home') {
      nextIdx = 0;
    } else if (ev.key === 'End') {
      nextIdx = tabOrder.length - 1;
    }
    if (nextIdx >= 0) {
      ev.preventDefault();
      setTab(tabOrder[nextIdx]!);
      tabRefs.current[nextIdx]?.focus({ preventScroll: true });
    }
  };

  return (
    <div className="qe-inspector" data-qe-inspector="">
      <div
        className="qe-inspector-tabs"
        role="tablist"
        aria-label="笔记信息视图"
        data-active-index={activeIndex}
        onKeyDown={handleTabListKeyDown}
      >
        <span
          className="qe-inspector-tab-thumb"
          style={{ '--qe-tab-idx': activeIndex } as CSSProperties}
          aria-hidden="true"
        />
        <button
          ref={(el) => {
            tabRefs.current[0] = el;
          }}
          id={`${baseId}-tab-stats`}
          type="button"
          role="tab"
          tabIndex={tab === 'stats' ? 0 : -1}
          aria-selected={tab === 'stats'}
          aria-controls={`${baseId}-panel-stats`}
          aria-label="统计"
          title="统计"
          className={`qe-inspector-tab${tab === 'stats' ? ' is-active' : ''}`}
          onClick={() => setTab('stats')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
            <path d="M5 17v-5M9.5 17V7M14.5 17v-7M19 17v-3" />
          </svg>
        </button>
        <button
          ref={(el) => {
            tabRefs.current[1] = el;
          }}
          id={`${baseId}-tab-outline`}
          type="button"
          role="tab"
          tabIndex={tab === 'outline' ? 0 : -1}
          aria-selected={tab === 'outline'}
          aria-controls={`${baseId}-panel-outline`}
          aria-label="大纲"
          title="大纲"
          className={`qe-inspector-tab${tab === 'outline' ? ' is-active' : ''}`}
          onClick={() => setTab('outline')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
            <circle cx="5" cy="7" r="1.1" fill="currentColor" stroke="none" />
            <circle cx="5" cy="12" r="1.1" fill="currentColor" stroke="none" />
            <circle cx="5" cy="17" r="1.1" fill="currentColor" stroke="none" />
            <path d="M9 7h10M9 12h10M9 17h10" />
          </svg>
        </button>
        <button
          ref={(el) => {
            tabRefs.current[2] = el;
          }}
          id={`${baseId}-tab-backlinks`}
          type="button"
          role="tab"
          tabIndex={tab === 'backlinks' ? 0 : -1}
          aria-selected={tab === 'backlinks'}
          aria-controls={`${baseId}-panel-backlinks`}
          aria-label="反向链接"
          title={`反向链接（${backlinks.length}）`}
          className={`qe-inspector-tab${tab === 'backlinks' ? ' is-active' : ''}`}
          onClick={() => setTab('backlinks')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 14 4 9l5-5" />
            <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
          </svg>
        </button>
      </div>

      {tab === 'stats' && (
        <div
          id={`${baseId}-panel-stats`}
          className="qe-inspector-panel"
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-stats`}
        >
          <div className="qe-inspector-grid">
            <div className="qe-inspector-card">
              <div className="qe-inspector-card-top">
                <span className="qe-inspector-val">{stats.words.toLocaleString('zh-CN')}</span>
                <svg className="qe-inspector-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
                  <path d="M8 9h8M8 13h5" />
                </svg>
              </div>
              <div className="qe-inspector-label">字数</div>
            </div>

            <div className="qe-inspector-card">
              <div className="qe-inspector-card-top">
                <span className="qe-inspector-val">{stats.chars.toLocaleString('zh-CN')}</span>
                <span className="qe-inspector-glyph" aria-hidden="true">Aa</span>
              </div>
              <div className="qe-inspector-label">字符</div>
            </div>

            <div className="qe-inspector-card">
              <div className="qe-inspector-card-top">
                <span className="qe-inspector-val">{stats.paragraphs.toLocaleString('zh-CN')}</span>
                <span className="qe-inspector-glyph" aria-hidden="true">¶</span>
              </div>
              <div className="qe-inspector-label">段落</div>
            </div>

            <div className="qe-inspector-card">
              <div className="qe-inspector-card-top">
                <span className="qe-inspector-val">
                  {stats.readingMinutes === 0 ? '0分钟' : `${stats.readingMinutes}分钟`}
                </span>
                <svg className="qe-inspector-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
              </div>
              <div className="qe-inspector-label">阅读时间</div>
            </div>
          </div>

          <div className="qe-inspector-dates">
            <div className="qe-inspector-date-row">
              <div className="qe-inspector-date-text">
                <span className="qe-inspector-date-val">{formatZhDateTime(updatedAt)}</span>
                <span className="qe-inspector-label">编辑日期</span>
              </div>
              <svg className="qe-inspector-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="16" rx="2" />
                <path d="M3 10h18M8 3v4M16 3v4" />
              </svg>
            </div>
            <div className="qe-inspector-date-sep" aria-hidden="true" />
            <div className="qe-inspector-date-row">
              <div className="qe-inspector-date-text">
                <span className="qe-inspector-date-val">{formatZhDateTime(createdAt)}</span>
                <span className="qe-inspector-label">创建日期</span>
              </div>
              <svg className="qe-inspector-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="16" rx="2" />
                <path d="M3 10h18M8 3v4M16 3v4" />
              </svg>
            </div>
          </div>
        </div>
      )}

      {tab === 'outline' && (
        <div
          id={`${baseId}-panel-outline`}
          className="qe-inspector-panel"
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-outline`}
        >
          {outline.length === 0 ? (
            <div className="qe-inspector-empty">暂无标题大纲</div>
          ) : (
            <ul className="qe-inspector-list">
              {outline.map((h) => (
                <li key={`${h.blockIndex}-${h.level}`}>
                  <button
                    type="button"
                    className="qe-inspector-list-btn"
                    style={{ paddingInlineStart: `${10 + (h.level - 1) * 12}px` }}
                    onClick={() => onSelectHeading?.(h.blockIndex)}
                  >
                    <span className="qe-inspector-h-lvl">H{h.level}</span>
                    <span className="qe-inspector-list-title">{h.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'backlinks' && (
        <div
          id={`${baseId}-panel-backlinks`}
          className="qe-inspector-panel"
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-backlinks`}
        >
          {backlinks.length === 0 ? (
            <div className="qe-inspector-empty">暂无反向链接</div>
          ) : (
            <ul className="qe-inspector-list">
              {backlinks.map((bl) => (
                <li key={bl.id}>
                  <button
                    type="button"
                    className="qe-inspector-list-btn is-col"
                    onClick={(ev) =>
                      onSelectBacklink?.(bl.id, {
                        inPopup: ev.metaKey || ev.ctrlKey,
                        anchor: ev.currentTarget,
                      })
                    }
                  >
                    <span className="qe-inspector-list-title">{bl.title || '未命名笔记'}</span>
                    {bl.excerpt && <span className="qe-inspector-list-sub">{bl.excerpt}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
