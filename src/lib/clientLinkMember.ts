/** Kept apart from clientLink.ts: startup code needs only this. */
const TAB_KEY = 'aitask:client-link';

/** The restricted Client member that a company's private links sign in as. */
export const isClientLinkMember = (user: { id?: string } | null | undefined) => Boolean(user?.id?.startsWith('client-link-'));

/** This tab was opened through a private link: after it ends, show the link page, not the team sign-in. */
export const markClientLinkTab = () => {
  try { window.sessionStorage.setItem(TAB_KEY, '1'); } catch { /* storage unavailable */ }
};
export const isClientLinkTab = () => {
  try { return window.sessionStorage.getItem(TAB_KEY) === '1'; } catch { return false; }
};
export const clearClientLinkTab = () => {
  try { window.sessionStorage.removeItem(TAB_KEY); } catch { /* storage unavailable */ }
};
