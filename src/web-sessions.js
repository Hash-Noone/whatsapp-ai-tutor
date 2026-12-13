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
  const codes = new Map();
  function persist() {
    if (!path) return;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path + '.tmp', JSON.stringify(Object.fromEntries(sessions)), { mode: 0o600 });
    renameSync(path + '.tmp', path);
  }
  return {
    open(token) {
      if (/^[a-f0-9]{64}$/.test(token ?? '') && sessions.has(hash(token))) {
        return { token, ...sessions.get(hash(token)) };
      }
      if (sessions.size >= maxSessions) {
        throw Object.assign(new Error('Browser session capacity reached. Please try again later.'), { status: 503 });
      }
      token = randomBytes(32).toString('hex');
      const session = { id: 'web:' + randomBytes(16).toString('hex'), linked: false };
      sessions.set(hash(token), session);
      try { persist(); } catch (error) { sessions.delete(hash(token)); throw error; }
      return { token, ...session };
    },
    issue(id) {
      for (const [key, value] of codes) if (value.id === id || value.expires <= now()) codes.delete(key);
      const code = randomBytes(5).toString('hex').toUpperCase();
      codes.set(hash(code), { id, expires: now() + 10 * 60_000 });
      return code;
    },
    link(token, code) {
      const key = hash(String(code).replace(/[\s-]/g, '').toUpperCase());
      const pending = codes.get(key);
      if (!pending || pending.expires <= now()) return false;
      const previous = sessions.get(hash(token));
      if (!previous) return false;
      sessions.set(hash(token), { id: pending.id, linked: true });
      try { persist(); } catch (error) { sessions.set(hash(token), previous); throw error; }
      codes.delete(key);
      return true;
    },
  };
}
