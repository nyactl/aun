const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/** Counts the words of a text; numbers count, punctuation and markup do not. */
export function countWords(text: string): number {
  let count = 0;
  for (const segment of segmenter.segment(text)) {
    if (segment.isWordLike === true) {
      count++;
    }
  }
  return count;
}

/** Whole minutes it takes to read the words, at least one for any text. */
export function readingMinutes(words: number, wordsPerMinute: number): number {
  return words === 0 ? 0 : Math.max(1, Math.round(words / wordsPerMinute));
}

export function describeCount(words: number, wordsPerMinute: number, selected: boolean): string {
  const noun = words === 1 ? 'word' : 'words';
  if (selected) {
    return `${words.toLocaleString('en')} ${noun} selected`;
  }
  return `${words.toLocaleString('en')} ${noun} · ${readingMinutes(words, wordsPerMinute)} min read`;
}
