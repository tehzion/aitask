import { msg, type MessageDescriptor } from './messages';
import { userFacingText } from './userFacingMessage';

/** Database wording that names no rule, so it would not help the reader. */
const vague = /contains invalid data\.$|^The command (?:was not applied|could not be confirmed)\.$/i;

/** What to say once a refused save has been undone: the real reason when the server gave one. */
export const refusedSaveMessage = ({ error, code }: { error?: string; code?: string }): MessageDescriptor => {
  if (code === 'FORBIDDEN') return msg('errors.refusedSaveRestored');
  if (code === 'NOT_FOUND') return msg('errors.refusedSaveMissing');
  if (!error || vague.test(error.trim())) return msg('errors.refusedSaveInvalid');
  return msg('errors.refusedSaveReason', { reason: userFacingText(error) });
};
