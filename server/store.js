/**
 * Optional cross-device persistence via Supabase.
 *
 * Honey works entirely without this — the phone keeps history in local storage.
 * Add SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (or an anon key with the RLS
 * policy in deploy/supabase.sql) and the same history follows you between
 * devices. Calls are fire-and-forget so a slow database never delays a reply.
 */
import { config } from './config.js';

const { url, key, table } = config.supabase;
export const syncEnabled = Boolean(url && key);

function headers() {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
}

export async function saveTurn({ sessionId, role, content, brain }) {
  if (!syncEnabled || !sessionId || !content) return;
  try {
    await fetch(`${url}/rest/v1/${table}`, {
      method: 'POST',
      headers: { ...headers(), Prefer: 'return=minimal' },
      body: JSON.stringify([
        { session_id: sessionId, role, content: content.slice(0, 12_000), brain: brain || 'demo' },
      ]),
    });
  } catch {
    /* history is a nicety, never a blocker */
  }
}

export async function loadHistory(sessionId, limit = 60) {
  if (!syncEnabled || !sessionId) return [];
  try {
    const query = new URLSearchParams({
      session_id: `eq.${sessionId}`,
      select: 'role,content,created_at',
      order: 'created_at.asc',
      limit: String(Math.min(200, limit)),
    });
    const res = await fetch(`${url}/rest/v1/${table}?${query}`, { headers: headers() });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export async function clearHistory(sessionId) {
  if (!syncEnabled || !sessionId) return false;
  try {
    const res = await fetch(`${url}/rest/v1/${table}?session_id=eq.${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      headers: headers(),
    });
    return res.ok;
  } catch {
    return false;
  }
}
