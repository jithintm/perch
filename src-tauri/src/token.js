// Runs in the sign-in window. evaluateJavaScript cannot wait for a promise, so the work is left on window and collected by the next call.
(() => {
  if (location.protocol !== "https:" || location.hostname !== "outlook.live.com") return null;
  const state = (window.__letterbox ??= { busy: false, out: null });
  if (!state.busy) {
    state.busy = true;
    const unseal = async (sealed, memo) => {
  const opened = [];
  const cookie = document.cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith('msal.cache.encryption='));
  let sealing = null;
  try { sealing = cookie && JSON.parse(decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1))); } catch (error) {}
  if (!sealing || !sealing.key || !sealing.id || !sealed.length) return opened;
  const bytes = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=')),
    (character) => character.charCodeAt(0));
  const base = await crypto.subtle.importKey('raw', bytes(sealing.key), 'HKDF', false, ['deriveKey']);
  for (const [key, entry] of sealed) {
    if (entry.id !== sealing.id) continue;
    if (!memo.has(entry.nonce)) {
      // MSAL binds an entry to the client id in its key, or to an empty context when the key has none.
      const contexts = [...(String(key).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || []), ''];
      for (const context of new Set(contexts)) {
        try {
          const derived = await crypto.subtle.deriveKey(
            {name: 'HKDF', salt: bytes(entry.nonce), hash: 'SHA-256', info: new TextEncoder().encode(context)},
            base, {name: 'AES-GCM', length: 256}, false, ['decrypt']);
          const data = await crypto.subtle.decrypt({name: 'AES-GCM', iv: new Uint8Array(12)}, derived, bytes(entry.data));
          memo.set(entry.nonce, JSON.parse(new TextDecoder().decode(data)));
          break;
        } catch (error) {}
      }
    }
    if (memo.has(entry.nonce)) opened.push([key, memo.get(entry.nonce)]);
  }
  return opened;
};
    (async () => {
      const entries = [], sealed = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        let e;
        try { e = JSON.parse(localStorage.getItem(key)); } catch { continue; }
        if (!e || typeof e !== "object") continue;
        if (e.id && e.nonce && e.data) sealed.push([key, e]); else entries.push(e);
      }
      for (const [, e] of await unseal(sealed, new Map())) entries.push(e);
      const t = entries.find((e) => e && e.secret && e.credentialType === "AccessToken" && (e.target || "").includes("Mail.Read") && Number(e.expiresOn) * 1000 > Date.now() + 120000);
      state.out = t ? { token: t.secret, anchor: String(t.homeAccountId || "").split(".")[0], scopes: String(t.target || "").split(" ").map((n) => n.split("/").pop()) } : null;
      state.busy = false;
    })().catch(() => { state.busy = false; });
  }
  return state.out;
})()
