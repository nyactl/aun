/**
 * Ranks titles against what the user typed: every typed word has to occur;
 * a title that starts with the query, or has a word starting with it, comes
 * first. Returns the indexes of the matching titles, best first.
 */
export function filterTitles(titles: readonly string[], query: string): number[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const whole = words.join(' ');
  const scored: { index: number; score: number }[] = [];
  titles.forEach((title, index) => {
    const lower = title.toLowerCase();
    if (!words.every((word) => lower.includes(word))) {
      return;
    }
    let score = 2;
    if (whole === '' || lower.startsWith(whole)) {
      score = 0;
    } else if (lower.split(/\s+/).some((word) => word.startsWith(words[0] ?? ''))) {
      score = 1;
    }
    scored.push({ index, score });
  });
  return scored.sort((a, b) => a.score - b.score || a.index - b.index).map(({ index }) => index);
}
