import { describe, expect, it } from 'vitest';
import { activeMentionQuery, applyMention, findMentionedUserIds, splitMentions, suggestMentions } from './mentions';

const people = [
  { id: 'gan', name: 'Staff Gan' },
  { id: 'staff', name: 'Staff' },
  { id: 'mabel', name: 'HOD Mabel' },
];

describe('mentions', () => {
  it('finds full-name mentions, longest name first, without double counting', () => {
    expect(findMentionedUserIds('Thanks @Staff Gan, see @hod mabel.', people)).toEqual(['gan', 'mabel']);
    expect(findMentionedUserIds('@Staff please check', people)).toEqual(['staff']);
    expect(findMentionedUserIds('mail me at me@Staff Gan', people)).toEqual([]);
    expect(findMentionedUserIds('no mentions here', people)).toEqual([]);
  });

  it('suggests and completes names while typing', () => {
    expect(activeMentionQuery('hello @Ma')).toBe('Ma');
    expect(activeMentionQuery('a@b')).toBeNull();
    expect(suggestMentions('hello @ma', people).map(item => item.id)).toEqual(['mabel']);
    expect(applyMention('hello @ma', people[2])).toBe('hello @HOD Mabel ');
  });

  it('splits text for highlighting', () => {
    expect(splitMentions('Hi @Staff Gan!', ['Staff Gan', 'Staff'])).toEqual([
      { text: 'Hi ', mention: false },
      { text: '@Staff Gan', mention: true },
      { text: '!', mention: false },
    ]);
  });
});
