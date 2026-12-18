/**
 * The id of each track: its own id, else its label. Two tracks without an id and with the same
 * label (two external subtitles both called "English") had the same id, and selecting one showed
 * both. The first keeps the plain id, so ids apps already know stay the same; a later duplicate
 * gets `#<index>`, and a track without id and label gets its index.
 */
export function trackIds(
  tracks: ArrayLike<{ id?: string; label?: string }>
): string[] {
  const used = new Set<string>();
  const ids: string[] = [];
  for (let i = 0; i < tracks.length; i++) {
    const base = tracks[i]!.id || tracks[i]!.label || String(i);
    const id = used.has(base) ? `${base}#${i}` : base;
    used.add(id);
    ids.push(id);
  }
  return ids;
}
