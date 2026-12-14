const letters = (text) => text.replace(/<[^>]*>|&\w+;|https?:\/\/\S+/g, ' ').toLowerCase().replace(/[^a-z]/g, '');

export function correctLetter(question, sources) {
  const excerpt = question.match(/“([^”]+)”/)[1];
  const corpus = sources.map(({ text }) => letters(text)).join('|');
  const options = [...question.matchAll(/^([A-D])\. (.+)$/gm)];
  return options.find(([, , option]) => corpus.includes(letters(excerpt.replaceAll('____', option))))[1];
}
