const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const CLOSING_FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*$/;
const REF_DEF_RE = /^ {0,3}\[[^\]]+\]:/;
const LIST_OR_QUOTE_RE = /^ {0,3}(?:[-*+]|\d{1,9}[.)]|>)(?:\s|$)/;
const INDENTED_RE = /^(?: {2,}|\t)/;

export const splitMarkdownBlocks = (content: string): string[] => {
  if (!content) {
    return [];
  }

  const blocks: string[] = [];
  const len = content.length;
  let pos = 0;
  let blockStart = 0;
  let splitPos = -1;
  let hasPrevNonBlank = false;
  let sawBlankLine = false;
  let openFenceChar = '';
  let openFenceLen = 0;
  let inMath = false;
  let inListOrQuote = false;

  while (pos < len) {
    const lineStart = pos;
    const nl = content.indexOf('\n', pos);
    const lineEnd = nl === -1 ? len : nl;
    const rawEnd = lineEnd > lineStart && content.charCodeAt(lineEnd - 1) === 13 ? lineEnd - 1 : lineEnd;
    const line = content.slice(lineStart, rawEnd);
    pos = nl === -1 ? len : nl + 1;

    if (openFenceLen > 0) {
      const closeMatch = CLOSING_FENCE_RE.exec(line);
      if (closeMatch && closeMatch[1][0] === openFenceChar && closeMatch[1].length >= openFenceLen) {
        openFenceChar = '';
        openFenceLen = 0;
      }
      continue;
    }

    const trimmed = line.trim();
    if (trimmed === '') {
      if (!inMath && hasPrevNonBlank && !sawBlankLine) {
        sawBlankLine = true;
        splitPos = lineStart;
      }
      continue;
    }

    if (REF_DEF_RE.test(line)) {
      return [content];
    }

    if (inMath) {
      if (trimmed.endsWith('$$')) {
        inMath = false;
      }
      continue;
    }

    const indented = INDENTED_RE.test(line);
    if (sawBlankLine) {
      if (!inListOrQuote && !indented) {
        blocks.push(content.slice(blockStart, splitPos));
        blockStart = lineStart;
        inListOrQuote = LIST_OR_QUOTE_RE.test(line);
      } else {
        inListOrQuote = indented ? true : LIST_OR_QUOTE_RE.test(line);
      }
      sawBlankLine = false;
    } else if (LIST_OR_QUOTE_RE.test(line)) {
      inListOrQuote = true;
    }

    hasPrevNonBlank = true;

    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      // Backtick info strings cannot contain backticks in CommonMark.
      if (marker[0] !== '`' || !line.slice(fenceMatch[0].length).includes('`')) {
        openFenceChar = marker[0];
        openFenceLen = marker.length;
        continue;
      }
    }

    if (trimmed === '$$' || (trimmed.startsWith('$$') && !trimmed.slice(2).includes('$$'))) {
      inMath = true;
    }
  }

  if (blockStart === 0) {
    return [content];
  }

  const tail = content.slice(blockStart);
  if (tail.trim()) {
    blocks.push(tail);
  }
  return blocks;
};
