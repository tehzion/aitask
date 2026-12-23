import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ insert: vi.fn(), from: vi.fn() }));
vi.mock('./supabaseClient', () => ({ shouldUseSecureSupabase: () => true, supabase: { from: mocks.from } }));
import { recordClientEvent } from './clientTelemetry';
const actor = { id: 'member-1', role: 'Staff' as const };
beforeEach(() => { mocks.insert.mockReset().mockResolvedValue({ error: null }); mocks.from.mockReset().mockReturnValue({ insert: mocks.insert }); });
afterEach(() => vi.unstubAllEnvs());

it('is off by default and makes no request', async () => {
  vi.stubEnv('VITE_AITASK_CLIENT_TELEMETRY', '');
  await recordClientEvent(actor, { type: 'save_failure', code: 'OFFLINE' });
  expect(mocks.from).not.toHaveBeenCalled();
});

it('inserts only allowlisted event fields when explicitly enabled', async () => {
  vi.stubEnv('VITE_AITASK_CLIENT_TELEMETRY', 'true');
  await recordClientEvent(actor, { type: 'save_failure', code: 'OFFLINE' });
  expect(mocks.from).toHaveBeenCalledWith('aitask_client_events');
  expect(mocks.insert).toHaveBeenCalledWith({ member_id: 'member-1', role: 'Staff', event_type: 'save_failure', detail: 'OFFLINE', duration_ms: null, app_version: expect.stringMatching(/^[\w.+-]{1,60}$/), command_type: null, save_id: null });
});

it('never disrupts the user when telemetry transport fails', async () => {
  vi.stubEnv('VITE_AITASK_CLIENT_TELEMETRY', 'true');
  mocks.insert.mockRejectedValueOnce(new Error('network down'));
  await expect(recordClientEvent(actor, { type: 'chunk_load_failure' })).resolves.toBeUndefined();
});

it('does not transmit unrecognized error details', async () => {
  vi.stubEnv('VITE_AITASK_CLIENT_TELEMETRY', 'true');
  await recordClientEvent(actor, { type: 'save_failure', code: 'unexpected secret' as never });
  expect(mocks.insert).not.toHaveBeenCalled();
});

it('names the refusing rule by its code only', async () => {
  vi.stubEnv('VITE_AITASK_CLIENT_TELEMETRY', 'true');
  await recordClientEvent(actor, { type: 'save_failure', code: 'VALIDATION', entityTypes: ['task'], reason: '1a2b3c4d' });
  expect(mocks.insert).toHaveBeenLastCalledWith(expect.objectContaining({ detail: 'VALIDATION:task#1a2b3c4d' }));
  await recordClientEvent(actor, { type: 'save_failure', code: 'VALIDATION', entityTypes: ['task'], reason: 'Acme Co is not allowed' });
  expect(mocks.insert).toHaveBeenLastCalledWith(expect.objectContaining({ detail: 'VALIDATION:task' }));
});

it('names the action and the save, and drops anything that is not one', async () => {
  vi.stubEnv('VITE_AITASK_CLIENT_TELEMETRY', 'true');
  const saveId = '0b0f7f0e-3f0b-4c58-9d5e-1f7f8f6f0a11';
  await recordClientEvent(actor, { type: 'save_failure', code: 'CONFLICT', commandType: 'approval.review', saveId });
  expect(mocks.insert).toHaveBeenLastCalledWith(expect.objectContaining({ command_type: 'approval.review', save_id: saveId }));
  await recordClientEvent(actor, { type: 'save_failure', code: 'CONFLICT', commandType: 'Acme Co', saveId: 'Acme Co' });
  expect(mocks.insert).toHaveBeenLastCalledWith(expect.objectContaining({ command_type: null, save_id: null }));
});
