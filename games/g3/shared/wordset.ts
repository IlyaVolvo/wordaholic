/**
 * Group g3 word sets: games/g3/data/languages/<Language>/corpus.txt (+ optional corpus2.txt).
 * One word per line. A `#` note may follow the word.
 */
export const LANGUAGES_BASE = '/games/g3/data/languages';

export function wordLines(text: string): string[] {
  const words: string[] = [];
  for (const line of text.split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const hash = trimmed.indexOf('#');
    const word = (hash === -1 ? trimmed : trimmed.slice(0, hash)).trim();
    if (word) words.push(word);
  }
  return words;
}

/** `words` is required; `extraWords` comes from the optional corpus2.txt. */
export async function loadWordLists(dir: string): Promise<{ words: string[]; extraWords: string[] }> {
  const base = `${LANGUAGES_BASE}/${dir}`;
  const [wordsRes, extraRes] = await Promise.all([fetch(`${base}/corpus.txt`), fetch(`${base}/corpus2.txt`)]);
  if (!wordsRes.ok) throw new Error('Word list is missing');
  return {
    words: wordLines(await wordsRes.text()),
    extraWords: extraRes.ok ? wordLines(await extraRes.text()) : [],
  };
}
