import { randomBytes, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const hash = (value) => createHash('sha256').update(value).digest('hex');

// Browser credentials are random capabilities. Only their hashes are saved.
export function createWebSessions({ path, now = Date.now, maxSessions = 10_000 } = {}) {
  let saved = {};
  if (path) {
    try { saved = JSON.parse(readFileSync(path, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const sessions = new Map(Object.entries(saved));
  const revoked = new Map();
  const codes = new Map();
  const issuance = new Map();
  function newToken() {
    return randomBytes(32).toString('hex');
  }
  function persist() {
    if (!path) return;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path + '.tmp', JSON.stringify(Object.fromEntries(sessions)), { mode: 0o600 });
    renameSync(path + '.tmp', path);
  }
  return {
    open(token) {
      if (/^[a-f0-9]{64}$/.test(token ?? '')) {
        const key = hash(token);
        const session = sessions.get(key);
        if (session) return { token, ...session };
        if (revoked.get(key) > now()) return null;
        revoked.delete(key);
      }
      if (sessions.size >= maxSessions) {
        throw Object.assign(new Error('Browser session capacity reached. Please try again later.'), { status: 503 });
      }
      token = newToken();
      const session = { id: 'web:' + randomBytes(16).toString('hex'), linked: false };
      sessions.set(hash(token), session);
      try { persist(); } catch (error) { sessions.delete(hash(token)); throw error; }
      return { token, ...session };
    },
    issue(id) {
      const time = now();
      for (const [learner, window] of issuance) if (window.until <= time) issuance.delete(learner);
      const window = issuance.get(id) ?? { count: 0, until: time + 60_000 };
      if (window.count >= 3) return null;
      window.count++;
      issuance.set(id, window);
      for (const [key, value] of codes) if (value.id === id || value.expires <= time) codes.delete(key);
      const code = randomBytes(5).toString('hex').toUpperCase();
      codes.set(hash(code), { id, expires: time + 10 * 60_000 });
      return code;
    },
    link(token, code) {
      const key = hash(String(code).replace(/[\s-]/g, '').toUpperCase());
      const pending = codes.get(key);
      const time = now();
      if (!pending || pending.expires <= time) return false;
      if (!/^[a-f0-9]{64}$/.test(token ?? '')) return false;
      const oldKey = hash(token);
      const previous = sessions.get(oldKey);
      if (!previous) return false;
      const linked = { token: newToken(), id: pending.id, linked: true };
      const newKey = hash(linked.token);
      sessions.delete(oldKey);
      sessions.set(newKey, { id: linked.id, linked: true });
      try { persist(); } catch (error) {
        sessions.delete(newKey);
        sessions.set(oldKey, previous);
        throw error;
      }
      codes.delete(key);
      for (const [key, expires] of revoked) if (expires <= time) revoked.delete(key);
      if (revoked.size >= 1000) revoked.delete(revoked.keys().next().value);
      revoked.set(oldKey, time + 5 * 60_000);
      return linked;
    },
  };
}
