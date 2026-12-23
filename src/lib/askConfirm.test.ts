import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerQuestion, askConfirm, cancelQuestions, getPendingQuestion, subscribeQuestions } from './askConfirm';

const ask = (title: string) => askConfirm({ title, confirmLabel: 'Yes' });

describe('askConfirm', () => {
  afterEach(() => { cancelQuestions(); vi.unstubAllGlobals(); });

  it('shows one question at a time and answers each caller', async () => {
    const stop = subscribeQuestions(() => undefined);
    const first = ask('First');
    const second = ask('Second');
    expect(getPendingQuestion()?.title).toBe('First');
    answerQuestion(true);
    expect(getPendingQuestion()?.title).toBe('Second');
    answerQuestion(false);
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(false);
    expect(getPendingQuestion()).toBeNull();
    stop();
  });

  it('answers every open question with no when they are cancelled', async () => {
    const stop = subscribeQuestions(() => undefined);
    const answers = Promise.all([ask('First'), ask('Second')]);
    cancelQuestions();
    await expect(answers).resolves.toEqual([false, false]);
    stop();
  });

  it('uses the browser prompt when no dialog can be shown', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('window', { confirm });
    await expect(askConfirm({ title: 'Leave?', description: 'Lost.', confirmLabel: 'Leave' })).resolves.toBe(true);
    expect(confirm).toHaveBeenCalledWith('Leave?\n\nLost.');
  });
});
