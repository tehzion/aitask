// @mentions in task comments. A mention is "@" followed by a person's full
// name, so names with spaces ("@Staff Gan") work without a username system.

export interface MentionCandidate { id: string; name: string }

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentionPattern = (name: string) => new RegExp(`(^|[^\\p{L}\\p{N}_])@${escapeRegExp(name)}(?=$|[^\\p{L}\\p{N}_])`, 'iu');

/** The people named with "@Full Name" in the text, longest names matched first. */
export const findMentionedUserIds = (text: string, candidates: readonly MentionCandidate[]): string[] => {
  let remaining = text;
  const ids: string[] = [];
  [...candidates]
    .filter(candidate => candidate.name.trim())
    .sort((left, right) => right.name.length - left.name.length)
    .forEach(candidate => {
      const pattern = mentionPattern(candidate.name.trim());
      if (!pattern.test(remaining)) return;
      ids.push(candidate.id);
      // Blank the match so "@Staff Gan" does not also count as "@Staff".
      remaining = remaining.replace(new RegExp(pattern.source, 'giu'), (_match, lead: string) => `${lead} `);
    });
  return ids;
};

/** The partial name being typed after the last "@" at the end of the text. */
export const activeMentionQuery = (text: string): string | null => {
  const at = text.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && /[\p{L}\p{N}_]/u.test(text[at - 1])) return null; // an email address
  const query = text.slice(at + 1);
  if (query.length > 40 || /[\n@]/.test(query)) return null;
  return query;
};

export const suggestMentions = (text: string, candidates: readonly MentionCandidate[], limit = 5): MentionCandidate[] => {
  const query = activeMentionQuery(text);
  if (query === null) return [];
  const needle = query.trimStart().toLowerCase();
  return candidates
    .filter(candidate => candidate.name.toLowerCase().startsWith(needle) || candidate.name.toLowerCase().split(/\s+/).some(part => part.startsWith(needle)))
    .filter(candidate => candidate.name.toLowerCase() !== needle.trim())
    .slice(0, limit);
};

/** Replace the "@partial" being typed with the chosen full name. */
export const applyMention = (text: string, candidate: MentionCandidate) => {
  const at = text.lastIndexOf('@');
  return `${at < 0 ? text : text.slice(0, at)}@${candidate.name} `;
};

/** Split text into plain parts and mentions, for highlighting. */
export const splitMentions = (text: string, names: readonly string[]): { text: string; mention: boolean }[] => {
  const sorted = [...new Set(names.filter(Boolean))].sort((left, right) => right.length - left.length);
  if (sorted.length === 0) return [{ text, mention: false }];
  const pattern = new RegExp(`@(?:${sorted.map(escapeRegExp).join('|')})(?=$|[^\\p{L}\\p{N}_])`, 'giu');
  const parts: { text: string; mention: boolean }[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > 0 && /[\p{L}\p{N}_]/u.test(text[index - 1])) continue;
    if (index > last) parts.push({ text: text.slice(last, index), mention: false });
    parts.push({ text: match[0], mention: true });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), mention: false });
  return parts;
};
