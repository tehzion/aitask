import { useStore } from '../store';
import type { Task } from '../types';
import { useI18n } from '../components/I18nProvider';
import { getRevisionAllowance, type RevisionAllowance } from '../lib/revisionAllowance';

/**
 * Team-facing revision label: every round ("Revision 3"), plus the client's
 * share of the project allowance when the project sets one
 * ("Revision 3 · client 1 / 2"). Internal rounds never use up the allowance.
 */
export const useRevisionAllowance = (task: Pick<Task, 'revisionCount' | 'approvalHistory' | 'projectId'>): { allowance: RevisionAllowance; label: string } => {
  const projects = useStore(state => state.projects);
  const { t } = useI18n();
  const allowance = getRevisionAllowance(task, projects);
  const rounds = t('delivery.revision', { used: Math.max(0, Math.trunc(Number(task.revisionCount) || 0)) });
  const label = allowance.included === undefined
    ? rounds
    : `${rounds} · ${t('delivery.clientRevisionsOf', { used: allowance.used, included: allowance.included })}`;
  return { allowance, label };
};
