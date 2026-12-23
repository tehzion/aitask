import { useEffect, useState, useSyncExternalStore } from 'react';
import type ConfirmDialogType from './ConfirmDialog';
import { answerQuestion, cancelQuestions, getPendingQuestion, subscribeQuestions } from '../lib/askConfirm';
import { useStore } from '../store';

/** Shows questions from askConfirm. The dialog loads on first use, outside the startup bundle. */
export default function ConfirmHost() {
  const question = useSyncExternalStore(subscribeQuestions, getPendingQuestion);
  const memberId = useStore(state => state.currentUser?.id);
  const [Dialog, setDialog] = useState<typeof ConfirmDialogType>();

  useEffect(() => cancelQuestions, [memberId]);
  useEffect(() => {
    if (!question || Dialog) return;
    let active = true;
    import('./ConfirmDialog').then(
      module => { if (active) setDialog(() => module.default); },
      // Offline before the first use: the browser prompt still protects the work.
      () => { if (active) answerQuestion(window.confirm(question.title)); },
    );
    return () => { active = false; };
  }, [question, Dialog]);

  if (!question || !Dialog) return null;
  return (
    <Dialog
      labelledBy="app-confirm-title"
      title={question.title}
      description={question.description || ''}
      confirmLabel={question.confirmLabel}
      cancelLabel={question.cancelLabel}
      tone={question.tone}
      onConfirm={() => answerQuestion(true)}
      onClose={() => answerQuestion(false)}
    />
  );
}
