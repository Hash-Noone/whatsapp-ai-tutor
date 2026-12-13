export function lessonText(path, raw) {
  if (path.endsWith('.ipynb')) {
    raw = JSON.parse(raw).cells
      .filter((cell) => cell.cell_type === 'markdown')
      .map(({ source }) => Array.isArray(source) ? source.join('') : source)
      .join('\n\n');
  }
  const text = raw
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]\n]*\]\([^\n]*?\)/g, '')
    .replace(/<img\b[^>]*>/gi, '');
  if (!path.endsWith('.mdx')) return text.trim();

  let fence;
  return text.split(/\r?\n/).filter((line) => {
    if (fence) {
      if (closesFence(line, fence)) fence = undefined;
      return true;
    }
    fence = line.match(/^\s*(\x60{3,}|~{3,})/)?.[1];
    return !/^[ \t]*(?:import|export)\b/.test(line);
  }).join('\n').trim();
}

function closesFence(line, fence) {
  const marker = line.trim();
  return marker.length >= fence.length && [...marker].every((character) => character === fence[0]);
}

export function chunkLesson(text, title, limit = 1400) {
  const chunks = [];
  let heading = title;
  let current = '';
  let fenced = false;

  function flush() {
    if (current.trim().length >= 35) chunks.push({ title: heading, text: current.trim() });
    current = '';
  }

  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (/^\s*(?:\x60{3}|~{3})/.test(line)) fenced = !fenced;
    const section = !fenced && line.match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (section) {
      flush();
      heading = section[1].replace(/\s*\[\[[^\]]*\]\]\s*$/, '');
      continue;
    }
    let rest = line;
    while (rest.length > limit) {
      flush();
      let cut = rest.lastIndexOf(' ', limit);
      if (cut < limit / 2) cut = limit;
      if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--;
      current = rest.slice(0, cut);
      flush();
      rest = rest.slice(cut).trimStart();
    }
    if (current.length + rest.length + 1 > limit) flush();
    current = current ? current + '\n' + rest : rest;
  }
  flush();
  return chunks;
}
