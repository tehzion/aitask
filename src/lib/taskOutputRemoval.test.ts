import { beforeEach, describe, expect, it, vi } from 'vitest';

const files = vi.hoisted(() => ({ track: vi.fn(), remove: vi.fn() }));
vi.mock('./supabaseClient', async importOriginal => ({ ...await importOriginal<typeof import('./supabaseClient')>(), shouldUseSecureSupabase: () => true }));
vi.mock('./serviceFiles', () => ({ forgetPendingServiceFile: vi.fn(), uploadServiceFile: vi.fn(), trackPendingServiceFile: files.track, removeServiceFile: files.remove }));
import { useStore } from '../store';
import { removeTaskOutputFile } from './taskOutputUpload';
import type { AttachmentRef, Task, TaskStatus } from '../types';

const file = (name: string, uploadedBy: string): AttachmentRef => ({ id: name, bucket: 'client-service-files', path: `aitask-main/c1/m1/${name}`, fileName: name, mimeType: 'application/pdf', sizeBytes: 9, uploadedBy, uploadedAt: '2026-12-01T00:00:00.000Z' });
const seed = (status: TaskStatus, attachments: AttachmentRef[], role: 'Staff' | 'Client' = 'Staff') => {
  const user = { id: 'worker', name: 'Worker', role, department: 'Designer' } as never;
  const task = { id: 't1', title: 'Banner', clientId: 'c1', clientName: 'Company', serviceCycleId: 'm1', assignedTo: 'worker', createdBy: 'pm', department: 'Designer', status, isCompleted: false, priority: 'Medium', completionPercentage: 0, comments: [], approvalHistory: [], outputAttachments: attachments } as unknown as Task;
  useStore.setState({ currentUser: user, users: [user], tasks: [task], clients: [], projects: [], deliverables: [], backend: { ...useStore.getState().backend, mode: 'local', hasLocalChanges: false }, commitPendingMutation: vi.fn(async () => ({ ok: true })) as never });
  return task;
};
const names = () => useStore.getState().tasks[0].outputAttachments?.map(item => item.fileName);

describe('taking a file off a task', () => {
  beforeEach(() => { files.track.mockReset(); files.remove.mockReset().mockResolvedValue({ ok: true }); });

  it('removes only the chosen file and deletes the stored copy its uploader owns', async () => {
    const wrong = file('wrong.pdf', 'worker');
    const task = seed('In Progress', [wrong, file('right.pdf', 'worker')]);
    expect(await removeTaskOutputFile(task, wrong, () => true)).toEqual({ ok: true });
    expect(names()).toEqual(['right.pdf']);
    expect(files.remove).toHaveBeenCalledWith(wrong);
  });

  it('leaves the stored copy of a file someone else uploaded', async () => {
    const other = file('other.pdf', 'someone-else');
    expect((await removeTaskOutputFile(seed('In Progress', [other]), other, () => true)).ok).toBe(true);
    expect(names()).toEqual([]);
    expect(files.remove).not.toHaveBeenCalled();
  });

  it.each(['Waiting Approval', 'Approved', 'Completed', 'Cancelled'] as TaskStatus[])('keeps files on %s work', async status => {
    const sent = file('sent.pdf', 'worker');
    expect((await removeTaskOutputFile(seed(status, [sent]), sent, () => true)).ok).toBe(false);
    expect(names()).toEqual(['sent.pdf']);
    expect(files.remove).not.toHaveBeenCalled();
  });

  it('never lets a client remove a file, and never deletes before the save is confirmed', async () => {
    const shared = file('shared.pdf', 'worker');
    expect((await removeTaskOutputFile(seed('In Progress', [shared], 'Client'), shared, () => true)).ok).toBe(false);
    const task = seed('In Progress', [shared]);
    useStore.setState({ commitPendingMutation: vi.fn(async () => ({ ok: false, error: 'Offline' })) as never });
    expect((await removeTaskOutputFile(task, shared, () => true)).ok).toBe(false);
    expect(files.remove).not.toHaveBeenCalled();
  });
});
