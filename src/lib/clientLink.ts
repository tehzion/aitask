import { SECURE_WORKSPACE_ID } from './secureWorkspaceIds';
import { supabase } from './supabaseClient';

export { clearClientLinkTab, isClientLinkMember, isClientLinkTab, markClientLinkTab } from './clientLinkMember';

export const CLIENT_LINK_DIGITS = 6;
export type ClientLinkRefusal = 'unavailable' | 'wrong_digits' | 'locked' | 'retry';
type Refused = { ok: false; reason: ClientLinkRefusal; attemptsLeft?: number };
export type ClientLinkSignIn = { ok: true; taskId: string | null } | Refused;

/** The secret is after "#", which browsers never send to a server or put in a referrer. */
export const clientLinkUrl = (token: string, origin = window.location.origin) => `${origin}/client-link#${token}`;

export const clientLinkTokenFromHash = (hash: string) => {
  const token = hash.replace(/^#/, '');
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : '';
};

/** People may type the whole number; only its last 6 digits count. */
export const lastPhoneDigits = (value: string) => value.replace(/\D/g, '').slice(-CLIENT_LINK_DIGITS);

/** Mirrors private.aitask_phone_digits: a local leading 0 becomes Malaysia's 60. */
export const internationalPhoneDigits = (phone: string | undefined) => {
  const raw = (phone || '').replace(/\D/g, '');
  const digits = raw.startsWith('00') ? raw.slice(2) : raw.startsWith('0') ? `6${raw}` : raw;
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : '';
};

export const whatsAppUrl = (phoneDigits: string, text: string) => `https://wa.me/${phoneDigits}?text=${encodeURIComponent(text)}`;

const refusals = new Set<ClientLinkRefusal>(['unavailable', 'wrong_digits', 'locked', 'retry']);

export const requestClientLinkSignIn = async (token: string, digits: string): Promise<{ ok: true; tokenHash: string; taskId: string | null } | Refused> => {
  try {
    const { data, error } = await supabase.functions.invoke('aitask-client-link', {
      body: { token, digits },
      // Without a limit a stalled connection would leave the client on "Opening...".
      timeout: 20_000,
    });
    if (error || !data) return { ok: false, reason: 'retry' };
    if (data.ok === true && typeof data.tokenHash === 'string') {
      return { ok: true, tokenHash: data.tokenHash, taskId: typeof data.taskId === 'string' ? data.taskId : null };
    }
    return {
      ok: false,
      reason: refusals.has(data.reason) ? data.reason : 'retry',
      ...(Number.isInteger(data.attemptsLeft) ? { attemptsLeft: data.attemptsLeft as number } : {}),
    };
  } catch {
    return { ok: false, reason: 'retry' };
  }
};

export interface ClientLinkInfo { id: string; taskId: string | null; createdAt: string; expiresAt: string; lastUsedAt: string | null; locked: boolean }
export interface ClientLinkStatus { signedIn: boolean; links: ClientLinkInfo[] }

/** Null when this member may not manage the company's links. */
export const loadClientLinkStatus = async (clientId: string): Promise<ClientLinkStatus | null> => {
  const { data, error } = await supabase.rpc('aitask_client_link_status', { p_workspace_id: SECURE_WORKSPACE_ID, p_client_id: clientId });
  if (error) throw error;
  return data?.ok === true ? { signedIn: data.signedIn === true, links: Array.isArray(data.links) ? data.links : [] } : null;
};

export type CreatedClientLink =
  | { ok: true; url: string; phone: string; expiresAt: string }
  | { ok: false; error: string };

export const createClientLink = async (clientId: string, taskId?: string): Promise<CreatedClientLink> => {
  const failure = "The link couldn't be created. Please try again.";
  try {
    const { data, error } = await supabase.rpc('aitask_create_client_link', {
      p_workspace_id: SECURE_WORKSPACE_ID, p_client_id: clientId, p_task_id: taskId || null,
    });
    if (error) return { ok: false, error: error.code === '42501' ? "Only this company's Project Manager can send a client link." : failure };
    if (data?.ok === true) return { ok: true, url: clientLinkUrl(data.token), phone: data.phone, expiresAt: data.expiresAt };
    if (data?.reason === 'phone_missing') return { ok: false, error: "Add this company's phone number first. The client uses its last 6 digits to open the link." };
    if (data?.reason === 'duplicate_name') return { ok: false, error: 'Two companies have this name. Rename one before sending a link.' };
    if (data?.reason === 'task_unavailable') return { ok: false, error: 'The client cannot see this delivery yet.' };
    return { ok: false, error: failure };
  } catch {
    return { ok: false, error: failure };
  }
};

export const cancelClientLinks = async (clientId: string) => {
  try {
    const { data, error } = await supabase.rpc('aitask_revoke_client_links', { p_workspace_id: SECURE_WORKSPACE_ID, p_client_id: clientId });
    return !error && data?.ok === true;
  } catch {
    return false;
  }
};
