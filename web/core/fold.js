// Which versions of a figure are shown at once. A figure soon has dozens of
// versions, so the sidebar and the gallery show the recent ones plus the ones
// that matter, and fold the rest away.

const BUSY = ['draft', 'open', 'answered'];

export const newestFirst = versions =>
  [...versions].sort((a, b) => (b.created || '').localeCompare(a.created || '') || b.id.localeCompare(a.id));

/**
 * versions: newest first.  Returns
 *   shown    — the newest `limit`, plus starred ones, ones with unfinished notes, and `keep`
 *   older    — the rest, folded
 *   archived — versions the user put away
 *   busy     — Map of version id -> number of unfinished notes
 */
export function fold(versions, notes, { limit = 5, keep = [] } = {}) {
  const busy = new Map();
  for (const n of notes) if (BUSY.includes(n.status)) busy.set(n.version, (busy.get(n.version) || 0) + 1);
  const live = versions.filter(v => !v.archived);
  const shown = live.filter((v, i) => i < limit || v.starred || busy.has(v.id) || keep.includes(v.id));
  return { shown, older: live.filter(v => !shown.includes(v)), archived: versions.filter(v => v.archived), busy };
}
