/**
 * An 8-character fingerprint (FNV-1a) of the database rule message that refused
 * a save. Telemetry records this instead of the message, so a refusal can be
 * traced to its rule (`node scripts/find-refusal.mjs <code>`) without sending
 * any text. Keep in step with scripts/find-refusal.mjs.
 */
export const refusalCode = (message?: string | null): string | undefined => {
  const text = message?.trim();
  if (!text) return undefined;
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};
