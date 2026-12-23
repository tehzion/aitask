import { afterEach, describe, expect, it, vi } from 'vitest';
import { openClientLink, type ClientLinkAdmin } from '../../supabase/functions/aitask-client-link/openLink';
import { hasClientAccount } from './clientMessages';
import { presentNotification } from '../modules/notifications/services/notificationPresentation';
import type { AppNotification } from '../types';
import { clientLinkTokenFromHash, clientLinkUrl, internationalPhoneDigits, lastPhoneDigits, whatsAppUrl } from './clientLink';

const token = 'A'.repeat(43);

describe('client link addresses', () => {
  it('keeps the secret in the fragment, which is never sent to a server', () => {
    const url = new URL(clientLinkUrl(token, 'https://aitask.example'));
    expect(url.pathname + url.search).toBe('/client-link');
    expect(clientLinkTokenFromHash(url.hash)).toBe(token);
  });

  it('ignores anything that is not a link token', () => {
    expect(clientLinkTokenFromHash('')).toBe('');
    expect(clientLinkTokenFromHash('#access_token=x')).toBe('');
    expect(clientLinkTokenFromHash(`#${token}<script>`)).toBe('');
  });
});

describe('phone numbers', () => {
  it('writes saved numbers the way WhatsApp needs them', () => {
    expect(internationalPhoneDigits('012-345 6789')).toBe('60123456789');
    expect(internationalPhoneDigits('+60 12-345 6789')).toBe('60123456789');
    expect(internationalPhoneDigits('+65 9123 4567')).toBe('6591234567');
    expect(internationalPhoneDigits('123456')).toBe('');
    expect(internationalPhoneDigits('012-3456789 / 013-9876543')).toBe('');
    expect(internationalPhoneDigits(undefined)).toBe('');
  });

  it('takes the last 6 digits even when the whole number is typed', () => {
    expect(lastPhoneDigits('012-345 6789')).toBe('456789');
    expect(lastPhoneDigits('45a6')).toBe('456');
  });

  it('escapes the message in the WhatsApp address', () => {
    expect(new URL(whatsAppUrl('60123456789', 'A & B\nhttps://x.example/#t')).searchParams.get('text')).toBe('A & B\nhttps://x.example/#t');
  });
});

describe('hasClientAccount', () => {
  const member = { id: 'client-link-1', role: 'Client' as const, companyName: 'Alpha' };
  it('counts a link member only while the link is in use', () => {
    expect(hasClientAccount([{ ...member, hasLogin: true }], { clientName: 'alpha' })).toBe(true);
    expect(hasClientAccount([{ ...member, hasLogin: false }], { clientName: 'alpha' })).toBe(false);
  });
});

describe('openClientLink', () => {
  afterEach(() => vi.restoreAllMocks());
  const setup = (options: { verify?: unknown; attached?: string | null; signInUser?: string } = {}) => {
    const deleted: string[] = [];
    const rpc = vi.fn(async (name: string) => (name === 'aitask_verify_client_link'
      ? { data: options.verify ?? { ok: true, linkId: 'link', taskId: 'T-1', authUserId: null }, error: null }
      : { data: options.attached === undefined ? 'new-user' : options.attached, error: null }));
    const createUser = vi.fn(async () => ({ data: { user: { id: 'new-user' } }, error: null }));
    const admin = {
      rpc,
      auth: { admin: {
        createUser,
        getUserById: async (id: string) => ({ data: { user: { id, email: `${id}@client-link.aitask.invalid` } }, error: null }),
        deleteUser: async (id: string) => { deleted.push(id); return { error: null }; },
        generateLink: async () => ({ data: { user: { id: options.signInUser ?? options.attached ?? 'new-user' }, properties: { hashed_token: 'one-time' } }, error: null }),
      } },
    } as unknown as ClientLinkAdmin;
    return { admin, rpc, createUser, deleted };
  };

  it('returns a one-time sign-in and never passes the raw link on', async () => {
    const { admin, rpc } = setup();
    expect(await openClientLink(admin, token, '456789')).toEqual({ ok: true, tokenHash: 'one-time', taskId: 'T-1' });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(token);
  });

  it('refuses digits without a valid link before asking the database', async () => {
    const { admin, rpc } = setup();
    expect(await openClientLink(admin, '', '456789')).toEqual({ ok: false, reason: 'unavailable' });
    expect(await openClientLink(admin, token, '56789')).toEqual({ ok: false, reason: 'wrong_digits' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('makes no login for wrong digits', async () => {
    const { admin, createUser } = setup({ verify: { ok: false, reason: 'wrong_digits', attemptsLeft: 2 } });
    expect(await openClientLink(admin, token, '000000')).toEqual({ ok: false, reason: 'wrong_digits', attemptsLeft: 2 });
    expect(createUser).not.toHaveBeenCalled();
  });

  it('removes its own login when another sign-in was first or the link was cancelled', async () => {
    const first = setup({ attached: 'their-user' });
    expect((await openClientLink(first.admin, token, '456789')).ok).toBe(true);
    expect(first.deleted).toEqual(['new-user']);
    const cancelled = setup({ attached: null });
    expect(await openClientLink(cancelled.admin, token, '456789')).toEqual({ ok: false, reason: 'unavailable' });
    expect(cancelled.deleted).toEqual(['new-user']);
  });

  it('refuses a stranger account that Auth made for a deleted login', async () => {
    const { admin, deleted } = setup({ signInUser: 'stranger' });
    expect(await openClientLink(admin, token, '456789')).toEqual({ ok: false, reason: 'unavailable' });
    expect(deleted).toEqual(['stranger']);
  });
});

describe('the notice that a link was locked', () => {
  it('reads fully in Chinese apart from the company name', () => {
    const notice = { id: 'n', title: 'Client Link Locked', message: 'The private link for Acme Co was locked after 5 wrong tries. Check the saved phone number and send a new link.', createdAt: '', isRead: false, route: { page: 'clients', entityId: 'c' } } as unknown as AppNotification;
    const shown = presentNotification(notice, 'zh');
    expect(shown.title).toBe('客户链接已锁定');
    expect(shown.message.replace('Acme Co', '')).not.toMatch(/[A-Za-z]/);
  });
});
