export interface ConfirmQuestion {
  /** Already translated. */
  title: string;
  /** Already translated. */
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
}

export interface PendingQuestion extends ConfirmQuestion {
  resolve: (confirmed: boolean) => void;
}

let current: PendingQuestion | null = null;
const waiting: PendingQuestion[] = [];
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

export const getPendingQuestion = () => current;
export const subscribeQuestions = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** Answer the question on screen, then show the next one, if any. */
export const answerQuestion = (confirmed: boolean) => {
  const question = current;
  if (!question) return;
  current = waiting.shift() || null;
  notify();
  question.resolve(confirmed);
};

/** Signing out answers every open question with "no". */
export const cancelQuestions = () => {
  while (current) answerQuestion(false);
};

/**
 * Ask in the app's own dialog. Resolves true only when the person confirms.
 * Falls back to the browser prompt when no dialog can be shown.
 */
export const askConfirm = (question: ConfirmQuestion): Promise<boolean> => {
  if (listeners.size === 0) {
    return Promise.resolve(window.confirm([question.title, question.description].filter(Boolean).join('\n\n')));
  }
  return new Promise(resolve => {
    const pending = { ...question, resolve };
    if (current) waiting.push(pending); else current = pending;
    notify();
  });
};

type Translate = (key: string) => string;

export const confirmDiscard = (t: Translate) => askConfirm({
  title: t('Discard unsaved changes?'),
  description: t('What you changed here will be lost.'),
  confirmLabel: 'Discard changes',
  cancelLabel: 'Keep editing',
});

export const confirmLeave = (t: Translate) => askConfirm({
  title: t('feedback.leaveUnsaved'),
  description: t('What you changed here will be lost.'),
  confirmLabel: 'Leave page',
  cancelLabel: 'Stay here',
});
