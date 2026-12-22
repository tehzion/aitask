// Runtime-neutral so the same code runs in the Edge Function, in unit tests
// and in the sign-in check against a disposable database.

type Failure = { message?: string } | null;
export interface ClientLinkAdmin {
  // supabase-js returns a thenable builder here, not a Promise.
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: Failure }>;
  auth: { admin: {
    createUser(attributes: Record<string, unknown>): Promise<{ data: { user: { id: string } | null }; error: Failure }>;
    getUserById(id: string): Promise<{ data: { user: { id: string; email?: string } | null }; error: Failure }>;
    deleteUser(id: string): Promise<{ error: Failure }>;
    generateLink(params: { type: 'magiclink'; email: string }): Promise<{
      data: { user: { id: string } | null; properties: { hashed_token: string } | null }; error: Failure;
    }>;
  } };
}

export type ClientLinkResult =
  | { ok: true; tokenHash: string; taskId: string | null }
  | { ok: false; reason: 'unavailable' | 'wrong_digits' | 'locked' | 'retry'; attemptsLeft?: number };

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const DIGITS = /^[0-9]{6}$/;

const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
};

/** Nothing logged here may contain the link, the digits or the sign-in token. */
const logFailure = (step: string, error: Failure) => console.error('Client link sign-in failed', { step, message: error?.message || 'no result' });

/**
 * Check the private link together with the last 6 digits of the company's
 * phone number, then return a one-time sign-in token for that company's
 * restricted Client member. The database counts wrong tries and locks.
 */
export const openClientLink = async (admin: ClientLinkAdmin, token: unknown, digits: unknown): Promise<ClientLinkResult> => {
  if (typeof token !== 'string' || !TOKEN.test(token)) return { ok: false, reason: 'unavailable' };
  if (typeof digits !== 'string' || !DIGITS.test(digits)) return { ok: false, reason: 'wrong_digits' };

  const verified = await admin.rpc('aitask_verify_client_link', { p_token_hash: await sha256(token), p_digits: digits });
  const check = verified.data as { ok?: boolean; reason?: string; attemptsLeft?: number; linkId?: string; taskId?: string | null; authUserId?: string | null } | null;
  if (verified.error || !check) { logFailure('verify', verified.error); return { ok: false, reason: 'retry' }; }
  if (check.ok !== true) {
    if (check.reason === 'locked') return { ok: false, reason: 'locked' };
    if (check.reason === 'wrong_digits') return { ok: false, reason: 'wrong_digits', attemptsLeft: Number(check.attemptsLeft) || 0 };
    return { ok: false, reason: 'unavailable' };
  }

  let candidate = check.authUserId || null;
  let createdId: string | null = null;
  if (!candidate) {
    const created = await admin.auth.admin.createUser({
      // Never receives mail: ".invalid" is reserved and cannot be registered.
      email: `client-${crypto.randomUUID()}@client-link.aitask.invalid`,
      email_confirm: true,
      app_metadata: { aitask_client_link: true },
    });
    if (created.error || !created.data.user) { logFailure('create', created.error); return { ok: false, reason: 'retry' }; }
    candidate = createdId = created.data.user.id;
  }

  const attached = await admin.rpc('aitask_attach_client_link_user', { p_link_id: check.linkId, p_auth_user_id: candidate });
  const authUserId = typeof attached.data === 'string' ? attached.data : null;
  // Another person of the same company may have signed in first; share theirs.
  if (createdId && createdId !== authUserId) await admin.auth.admin.deleteUser(createdId);
  if (attached.error) { logFailure('attach', attached.error); return { ok: false, reason: 'retry' }; }
  if (!authUserId) return { ok: false, reason: 'unavailable' };

  const account = await admin.auth.admin.getUserById(authUserId);
  if (account.error || !account.data.user?.email) { logFailure('account', account.error); return { ok: false, reason: 'retry' }; }
  const signIn = await admin.auth.admin.generateLink({ type: 'magiclink', email: account.data.user.email });
  // Asking for an account cancelled a moment ago makes Auth create a new,
  // empty one. It belongs to nobody, so remove it and refuse.
  if (signIn.data?.user && signIn.data.user.id !== authUserId) {
    await admin.auth.admin.deleteUser(signIn.data.user.id);
    return { ok: false, reason: 'unavailable' };
  }
  if (signIn.error || !signIn.data?.properties?.hashed_token) { logFailure('token', signIn.error); return { ok: false, reason: 'retry' }; }
  return { ok: true, tokenHash: signIn.data.properties.hashed_token, taskId: check.taskId || null };
};
