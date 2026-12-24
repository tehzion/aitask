import { describe, expect, it } from 'vitest';
import { translateUiText } from './i18n';
import { refusedSaveMessage } from './refusedSaveMessage';
import '../test/chinese';
import './pageCopy';

const labels = [
  "Delete view",
  "Remove invalid delivery link",
  "Delete package",
  "Delete workflow",
  "Delete role",
  "Delete user",
  "Delete status",
  "Select registration",
  "Publishing",
  "Select at least one project for this member.",
  "Completed reviews will appear here.",
  "Cancelled cycles cannot receive carried work.",
  "Move the project through Active, Completed, and Closed in order.",
  "This task status could not be saved.",
  "The change was not saved. Try again.",
  "Unable to update the task.",
  "Unable to request account deactivation.",
  "Every service item needs a name and unit.",
  "Only the assigned staff member can start this task.",
  "This task does not require internal approval. Complete the task instead.",
  "Only the assigned executor can submit this task for review.",
  "Choose a deliverable from this client and cycle.",
  "The carried work is waiting to be saved.",
  "We couldn't save the plan. Please try again.",
  "Reconnect before changing the plan.",
  "We couldn't delete the plan. Please try again.",
  "Reconnect before deleting the plan.",
  "We couldn't add the add-on. Please try again.",
  "Reconnect before adding an add-on.",
  "We couldn't remove the add-on. Please try again.",
  "Reconnect before removing an add-on."
];

describe('copy the older checks let through', () => {
  it.each(labels)('"%s" has no English left in Chinese', label => {
    expect(translateUiText(label, 'zh')).not.toMatch(/[A-Za-z]{2,}/);
  });
});

describe('refused save message', () => {
  it('blames permission only when permission was the reason', () => {
    expect(refusedSaveMessage({ code: 'FORBIDDEN', error: 'x' }).id).toBe('errors.refusedSaveRestored');
    expect(refusedSaveMessage({ code: 'NOT_FOUND' }).id).toBe('errors.refusedSaveMissing');
    expect(refusedSaveMessage({ code: 'VALIDATION', error: 'The command contains invalid data.' }).id).toBe('errors.refusedSaveInvalid');
    expect(refusedSaveMessage({ code: 'VALIDATION', error: 'Start the task before sending it for review.' }))
      .toEqual({ id: 'errors.refusedSaveReason', values: { reason: 'Start the task before sending it for review.' } });
  });
});
