import type { Role } from '../types';
import { APP_BUILD_ID } from './appVersion';
import type { MutationErrorCode } from './secureWorkspace';
import { shouldUseSecureSupabase, supabase } from './supabaseClient';

type Actor = { id: string; role: Role };
type Event =
  | { type: 'banner_shown'; banner: 'conflict' | 'retry' | 'offline' | 'auth' | 'upgrade' | 'connection' | 'remote_update' }
  | { type: 'save_failure'; code: MutationErrorCode; entityTypes?: string[]; reason?: string; commandType?: string; saveId?: string }
  | { type: 'recovery_duration'; durationMs: number }
  | { type: 'chunk_load_failure' };

let actorForChunk: Actor | null = null;
export const setClientTelemetryActor = (actor: Actor | null) => { actorForChunk = actor; };
export const recordChunkLoadFailure = () => { if (actorForChunk) void recordClientEvent(actorForChunk, { type: 'chunk_load_failure' }); };

/** Best-effort, explicitly enabled, and never includes error text or workspace data (entity type names, a rule fingerprint, the app version, the action type and the save's random id only). */
export const recordClientEvent = async (actor: Actor, event: Event): Promise<void> => {
  if (import.meta.env.VITE_AITASK_CLIENT_TELEMETRY !== 'true' || !shouldUseSecureSupabase() || !actor.id) return;
  const bannerTypes = ['conflict', 'retry', 'offline', 'auth', 'upgrade', 'connection', 'remote_update'];
  const errorCodes = ['OFFLINE', 'CONFLICT', 'FORBIDDEN', 'VALIDATION', 'NOT_FOUND', 'RETRY_REQUIRED', 'AUTH_REQUIRED'];
  if (event.type === 'banner_shown' && !bannerTypes.includes(event.banner)) return;
  if (event.type === 'save_failure' && !errorCodes.includes(event.code)) return;
  if (event.type === 'recovery_duration' && !Number.isFinite(event.durationMs)) return;
  if (!['banner_shown', 'save_failure', 'recovery_duration', 'chunk_load_failure'].includes(event.type)) return;
  // Entity type names only (lowercase identifiers); never ids, names or data.
  const types = event.type === 'save_failure'
    ? (event.entityTypes || []).filter(type => /^[a-z_]{1,40}$/.test(type)).slice(0, 12).join(',')
    : '';
  const rule = event.type === 'save_failure' && /^[0-9a-f]{8}$/.test(event.reason || '') ? `#${event.reason}` : '';
  const detail = event.type === 'banner_shown' ? event.banner : event.type === 'save_failure' ? `${event.code}${types ? `:${types}` : ''}${rule}` : null;
  const duration = event.type === 'recovery_duration' ? Math.min(86_400_000, Math.max(0, Math.round(event.durationMs))) : null;
  // One save keeps its id through every retry, so failures are counted per save
  // (count distinct save_id), not per attempt.
  const save = event.type === 'save_failure' ? event : undefined;
  const commandType = /^[a-z_]+(\.[a-z_]+){0,3}$/.test(save?.commandType || '') ? save!.commandType!.slice(0, 60) : null;
  const saveId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(save?.saveId || '') ? save!.saveId! : null;
  const appVersion = APP_BUILD_ID.replace(/[^\w.+-]/g, '').slice(0, 60) || null;
  try {
    await supabase.from('aitask_client_events').insert({ member_id: actor.id, role: actor.role, event_type: event.type, detail, duration_ms: duration,
      app_version: appVersion, command_type: commandType, save_id: saveId });
  } catch {
    // Telemetry must never affect a save or its recovery.
  }
};
