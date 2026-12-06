import React from 'react';
import '../lib/pageCopy';
import { applyMention, splitMentions, suggestMentions, type MentionCandidate } from '../lib/mentions';
import { useI18n } from './I18nProvider';

/** Names to pick while typing "@" in a comment; picking one completes the name. */
export const MentionSuggestions: React.FC<{ text: string; candidates: readonly MentionCandidate[]; onPick: (next: string) => void }> = ({ text, candidates, onPick }) => {
  const { t } = useI18n();
  const suggestions = suggestMentions(text, candidates);
  if (suggestions.length === 0) return null;
  return (
    <div role="group" aria-label={t('Mention a teammate')} className="mt-1.5 flex flex-wrap gap-1.5">
      {suggestions.map(candidate => (
        <button
          key={candidate.id}
          type="button"
          onClick={() => onPick(applyMention(text, candidate))}
          className="min-h-8 rounded-full border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
        >
          @<span data-i18n-skip>{candidate.name}</span>
        </button>
      ))}
    </div>
  );
};

/** Comment text with @mentions of known people shown in bold. */
export const CommentText: React.FC<{ text: string; names: readonly string[] }> = ({ text, names }) => (
  <>
    {splitMentions(text, names).map((part, index) => part.mention
      ? <strong key={index} className="font-semibold text-accent">{part.text}</strong>
      : <React.Fragment key={index}>{part.text}</React.Fragment>)}
  </>
);
