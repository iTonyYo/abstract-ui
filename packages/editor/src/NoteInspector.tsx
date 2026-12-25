import { useMemo, useState } from 'react';
import { splitMarkdownBlocks } from '@qipao/markdown';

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

/** Compute Bear-style accurate word, character, paragraph, and reading-time statistics. */
export function computeNoteStats(markdown: string): NoteInspectorStats {
  const cleaned = markdown
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/```whiteboard[\s\S]*?```/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[(?:id:[^|\]]+\|)?([^|\]]+?)(?:\|([^\]]+))?\]\]/g, (_, a: string, b?: string) => b || a);

  const withoutSyntax = cleaned
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)]|>)\s*/gm, '')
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
    const text = m[2]!
      .replace(/<!--[\s\S]*?-->/g, '')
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

  const activeIndex = tab === 'stats' ? 0 : tab === 'outline' ? 1 : 2;

  return (
    <div className="qe-inspector" data-qe-inspector="">
      <div
        className="qe-inspector-tabs"
        role="tablist"
        aria-label="笔记信息视图"
        data-active-index={activeIndex}
      >
        <span
          className="qe-inspector-tab-thumb"
          style={{ transform: `translateX(${activeIndex * 100}%)` }}
          aria-hidden="true"
        />
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'stats'}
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
          type="button"
          role="tab"
          aria-selected={tab === 'outline'}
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
          type="button"
          role="tab"
          aria-selected={tab === 'backlinks'}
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
        <div className="qe-inspector-panel" role="tabpanel">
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
        <div className="qe-inspector-panel" role="tabpanel">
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
        <div className="qe-inspector-panel" role="tabpanel">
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
