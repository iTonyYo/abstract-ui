/**
 * Optimistic title = Markdown first non-empty line ATX H1.
 */

export const TITLE_MAX_CHARS = 80;

export type LeadingH1Inspection =
  | { kind: 'title'; text: string; clipped: boolean }
  | { kind: 'empty' }
  | { kind: 'none' };

export function extractRawLeadingH1Body(markdown: string): { present: boolean; body: string } {
  const lines = (markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  for (const line of lines) {
    if (line.trim() === '') continue;
    if (!/^ {0,3}#(?:[ \t]|$)/.test(line)) return { present: false, body: '' };
    const body = line
      .replace(/^ {0,3}#/, '')
      .replace(/^[ \t]/, '')
      .trim()
      .replace(/[ \t]+#+[ \t]*$/, '')
      .trim();
    return { present: true, body };
  }
  return { present: false, body: '' };
}

export function inspectLeadingH1(markdown: string): LeadingH1Inspection {
  const raw = extractRawLeadingH1Body(markdown);
  if (!raw.present) return { kind: 'none' };
  if (!raw.body) return { kind: 'empty' };
  const chars = Array.from(raw.body);
  return {
    kind: 'title',
    text: chars.slice(0, TITLE_MAX_CHARS).join(''),
    clipped: chars.length > TITLE_MAX_CHARS,
  };
}

export interface OptimisticTitleResult {
  title: string;
  clipped: boolean;
  hasTitle: boolean;
  emptyHeading: boolean;
  cleared: boolean;
}

export function resolveOptimisticTitle(input: {
  draft: string;
  baselineHadH1: boolean;
  currentTitle: string;
  untitledFallback: string;
}): OptimisticTitleResult {
  const { draft, baselineHadH1, currentTitle, untitledFallback } = input;
  const current = currentTitle.trim() || untitledFallback;
  const info = inspectLeadingH1(draft);
  if (info.kind === 'title') {
    return {
      title: info.text || untitledFallback,
      clipped: info.clipped,
      hasTitle: true,
      emptyHeading: false,
      cleared: false,
    };
  }
  if (info.kind === 'empty') {
    return {
      title: current,
      clipped: false,
      hasTitle: false,
      emptyHeading: true,
      cleared: false,
    };
  }
  if (baselineHadH1) {
    return {
      title: untitledFallback,
      clipped: false,
      hasTitle: false,
      emptyHeading: false,
      cleared: true,
    };
  }
  return {
    title: current,
    clipped: false,
    hasTitle: false,
    emptyHeading: false,
    cleared: false,
  };
}

export function prepareTitleEditSelection(input: {
  draft: string;
  currentTitle: string;
  untitledFallback: string;
}): { draft: string; start: number; end: number; changed: boolean } {
  const normalized = (input.draft ?? '').replace(/\r\n?/g, '\n');
  const title = input.currentTitle.trim();
  const isDefault = !title || title === input.untitledFallback;
  const lines = normalized.split('\n');
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.trim() === '') {
      offset += line.length + 1;
      continue;
    }
    const match = /^( {0,3}#[ \t]*)(.*)$/.exec(line);
    if (match) {
      const prefixLen = match[1]!.length;
      const contentRaw = match[2] ?? '';
      const content = contentRaw.replace(/[ \t]+#+[ \t]*$/, '').trim();
      if (content) {
        const start = offset + prefixLen;
        return {
          draft: normalized,
          start,
          end: start + content.length,
          changed: false,
        };
      }
      const start = offset + prefixLen;
      return { draft: normalized, start, end: start, changed: false };
    }
    break;
  }
  if (isDefault) {
    return { draft: normalized, start: 0, end: 0, changed: false };
  }
  const rest = normalized.replace(/^\n+/, '');
  const heading = `# ${title}`;
  const inserted = rest.length > 0 ? `${heading}\n\n${rest}` : heading;
  return {
    draft: inserted,
    start: 2,
    end: 2 + title.length,
    changed: inserted !== normalized,
  };
}
