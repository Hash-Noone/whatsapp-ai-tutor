export function lessonText(path, raw) {
  return prepareLesson(path, raw).text;
}

function notebookParts(raw) {
  const { cells } = JSON.parse(raw);
  const parts = [];
  let line = 1;
  let depth = 0;
  let cellsDepth;
  let cellIndex = -1;
  let property;
  let sourceDepth;

  for (const [token, key] of raw.matchAll(/("(?:[^"\\]|\\.)*")(?=\s*:)|"(?:[^"\\]|\\.)*"|[{}\[\]\n]/g)) {
    if (token === '\n') {
      line++;
      continue;
    }
    if (token === '[' || token === '{') {
      if (token === '{' && depth === cellsDepth) {
        cellIndex++;
        if (parts.length && cells[cellIndex]?.cell_type === 'markdown') parts.push(['\n\n', line]);
      }
      depth++;
      if (property === '"cells"') cellsDepth = depth;
      if (property === '"source"') sourceDepth = depth;
      property = undefined;
    } else if (token === ']' || token === '}') {
      if (depth === sourceDepth) sourceDepth = undefined;
      if (depth === cellsDepth) cellsDepth = undefined;
      depth--;
    } else {
      if (cells[cellIndex]?.cell_type === 'markdown' && (sourceDepth === depth || property === '"source"')) {
        parts.push([JSON.parse(token), line]);
      }
      property = depth === 1 && key === '"cells"' || depth === cellsDepth + 1 && key === '"source"' ? key : undefined;
    }
  }
  return parts;
}

function prepareLesson(path, raw) {
  let lineNumbers;
  if (path.endsWith('.ipynb')) {
    const parts = notebookParts(raw);
    lineNumbers = [];
    let index = 0;
    for (const [part, line] of parts) {
      const lines = part.split('\n');
      for (const text of lines) {
        if (text) lineNumbers[index] ??= line;
        index++;
      }
      index--;
    }
    raw = parts.map(([part]) => part).join('');
  }
  const keepNewlines = (match) => match.replace(/[^\n]/g, '');
  const lines = raw
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, keepNewlines)
    .replace(/<!--[\s\S]*?-->/g, keepNewlines)
    .replace(/!\[[^\]\n]*\]\([^\n]*?\)/g, '')
    .replace(/<img\b[^>]*>/gi, keepNewlines)
    .split(/\r?\n/)
    .map((text, i) => ({ text, line: lineNumbers ? lineNumbers[i] : i + 1 }));
  let fence;
  const cleaned = path.endsWith('.mdx') ? lines.filter(({ text }) => {
    if (fence) {
      if (closesFence(text, fence)) fence = undefined;
      return true;
    }
    fence = openingFence(text);
    return !/^[ \t]*(?:import|export)\b/.test(text);
  }) : lines;
  const first = cleaned.findIndex(({ text }) => text.trim());
  return {
    text: cleaned.map(({ text }) => text).join('\n').trim(),
    lineNumbers: cleaned.slice(Math.max(first, 0)).map(({ line }) => line),
  };
}

function openingFence(line) {
  return line.match(/^[ \t]{0,3}(\x60{3,}|~{3,})/)?.[1];
}

function closesFence(line, fence) {
  const marker = line.trim();
  return marker.length >= fence.length && [...marker].every((character) => character === fence[0]);
}

export function chunkLesson(text, title, limit = 1400, lineNumbers) {
  const chunks = [];
  let heading = title;
  let documentTitle;
  let headingLine;
  let firstLine;
  let current = '';
  let fence;

  function flush() {
    if (current.trim().length >= 35) {
      chunks.push({ title: heading, documentTitle, text: current.trim(), line: headingLine ?? firstLine });
    }
    current = '';
    firstLine = undefined;
  }

  for (const [i, line] of text.replace(/\r/g, '').split('\n').entries()) {
    const lineNumber = lineNumbers ? lineNumbers[i] : i + 1;
    const section = !fence && line.match(/^ {0,3}(#{1,6})[ \t]+(.+)$/);
    if (section) {
      flush();
      heading = section[2].replace(/[ \t]+#+[ \t]*$/, '').replace(/\[\[[^\]]+\]\]$/, '').trim();
      if (section[1].length === 1) documentTitle = heading;
      headingLine = lineNumber;
      continue;
    }
    if (fence) {
      if (closesFence(line, fence)) fence = undefined;
    } else {
      fence = openingFence(line);
    }
    let rest = line;
    while (rest.length > limit) {
      flush();
      let cut = rest.lastIndexOf(' ', limit);
      if (cut < limit / 2) cut = limit;
      if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--;
      current = rest.slice(0, cut);
      firstLine = lineNumber;
      flush();
      rest = rest.slice(cut).trimStart();
    }
    if (current.length + rest.length + 1 > limit) flush();
    if (rest.trim()) firstLine ??= lineNumber;
    current = current ? current + '\n' + rest : rest;
  }
  flush();
  return chunks;
}

export function citedChunks(path, raw, title, url) {
  const { text, lineNumbers } = prepareLesson(path, raw);
  return chunkLesson(text, title, 1400, lineNumbers)
    .map(({ line, ...chunk }) => ({ ...chunk, url: url + '?plain=1#L' + line }));
}
