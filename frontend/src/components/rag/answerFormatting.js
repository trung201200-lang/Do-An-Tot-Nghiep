// Presentation only: every character is retained, including the original list markers.
// Unmarked prose is never rewritten or numbered. This is not an HTML/Markdown renderer.
const marker = /(?:Bước[ \t]+(\d{1,2})[:.)]|(\d{1,2})[.)])[ \t]+(?=\S)/giu;
const atStart = /^[ \t]*(?:Bước[ \t]+(\d{1,2})[:.)]|(\d{1,2})[.)])[ \t]+(?=\S)/iu;

function lineParts(line) {
  const matches = [...line.matchAll(marker)].filter(match => match.index === 0 || /\s/u.test(line[match.index - 1]));
  const number = match => Number(match[1] || match[2]);
  const prefix = matches.length ? line.slice(0, matches[0].index) : '';
  // Inline lists need an explicit beginning and consecutive numbers. Avoid treating
  // versions, IP addresses, ordinary quantities and inline code as instructions.
  if (!line.includes('`') && matches.length > 1 && (!prefix.trim() || /:\s*$/u.test(prefix))
      && matches.every((match, index) => number(match) > 0 && (!index || number(match) === number(matches[index - 1]) + 1))) {
    return [
      ...(prefix ? [{ type: 'paragraph', text: prefix }] : []),
      ...matches.map((match, index) => ({ type: 'ordered', value: number(match),
        text: line.slice(match.index, matches[index + 1]?.index) })),
    ];
  }
  const start = line.match(atStart);
  if (start && number(start) > 0) return [{ type: 'ordered', value: number(start), text: line }];
  if (/^[ \t]*[-*•][ \t]+\S/u.test(line)) return [{ type: 'unordered', text: line }];
  return [{ type: 'paragraph', text: line }];
}

export function formatAnswerBlocks(text) {
  const blocks = [];
  let fence = null, paragraphBreak = false;
  const lines = text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g)?.filter(Boolean) || [];
  for (const line of lines) {
    const delimiter = line.match(/^[ \t]*(`{3,}|~{3,})/u)?.[1];
    const protectedLine = fence !== null || delimiter !== undefined;
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter[0] === fence[0] && delimiter.length >= fence.length) fence = null;
    }
    if (!line.trim() && blocks.length) {
      const last = blocks.at(-1);
      if (last.type === 'paragraph') last.text += line;
      else last.items.at(-1).text += line;
      paragraphBreak = true;
      continue;
    }
    for (const part of protectedLine ? [{ type: 'paragraph', text: line }] : lineParts(line)) {
      const last = blocks.at(-1);
      if (part.type === 'paragraph') {
        if (last?.type === 'paragraph' && !paragraphBreak) last.text += part.text;
        else blocks.push({ ...part });
      } else if (last?.type === part.type && !paragraphBreak
          && (part.type === 'unordered' || last.items.at(-1).value + 1 === part.value)) {
        last.items.push(part);
      } else blocks.push({ type: part.type, items: [part] });
      paragraphBreak = false;
    }
  }
  return blocks;
}
