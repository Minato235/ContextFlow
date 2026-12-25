/** Remove an exact multi-word match only when the underlying audio windows overlap. */
export function removeOverlappingPrefix(previous: string, next: string): string {
  const tokens = (text: string) => Array.from(text.matchAll(/\S+/g), (match) => ({
    start: match.index!,
    normalized: match[0].toLocaleLowerCase().replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, ""),
  })).filter((word) => word.normalized);
  const left = tokens(previous);
  const right = tokens(next);
  for (let count = Math.min(left.length, right.length, 8); count >= 2; count--) {
    if (left.slice(-count).every((word, index) => word.normalized === right[index].normalized)) {
      return count === right.length ? "" : next.slice(right[count].start).trimStart();
    }
  }
  return next;
}
