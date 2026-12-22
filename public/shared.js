// ============================================================
//  Learn with Raj — shared.js
//  Used by the main page (script.js) and the admin page (admin/admin.js)
// ============================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";

// ── FIREBASE CONFIG ──────────────────────────────────────────
// The login helper pages must come from the site's own address, or browsers hide the result of a
// full-page login. vercel.json passes /__/ on to Firebase. Google only knows the live address, so
// other addresses (localhost, previews) use Firebase's own and have the pop-up login only.
const LIVE_HOST = 'learn-with-raj.vercel.app';
export const canLoginWithoutPopup = location.host === LIVE_HOST;

const firebaseConfig = {
  apiKey: "AIzaSyD-4w7oCyJHn0n3E_SH2VPqTaIn93rqQ18",
  authDomain: canLoginWithoutPopup ? LIVE_HOST : "learnwithraj-e1406.firebaseapp.com",
  projectId: "learnwithraj-e1406",
  messagingSenderId: "1012081771442",
  appId: "1:1012081771442:web:bfe4c85ce8e4114b2d9aab"
};

// ── INIT ─────────────────────────────────────────────────────
export const auth = getAuth(initializeApp(firebaseConfig));

// ── API ───────────────────────────────────────────────────────
export async function api(path, { method = 'GET', body, timeout = 45_000 } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (auth.currentUser) headers.Authorization = `Bearer ${await auth.currentUser.getIdToken()}`;
  const res  = await fetch(`/api${path}`, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(timeout) })
    .catch(err => { throw new Error(err.name === 'TimeoutError' ? 'That took too long. Please try again.' : 'Could not reach the server. Check your internet and try again.'); });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || 'The server did not respond. Please try again.');
  return data;
}

// Everything students type goes through this before it is put into the page.
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
}

export function plural(count, word) {
  return `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;
}

// ── DARK MODE ─────────────────────────────────────────────────
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === 'board' ? '#1d2b27' : '#f7f9fd'; // the phone's top bar
  document.querySelectorAll('.dark-toggle').forEach(b => { b.textContent = theme === 'board' ? 'Paper' : 'Blackboard'; });
}
function toggleDark() {
  const theme = document.documentElement.dataset.theme === 'board' ? 'paper' : 'board';
  localStorage.setItem('theme', theme);
  setTheme(theme);
}
setTheme(document.documentElement.dataset.theme);
document.querySelectorAll('.dark-toggle').forEach(b => b.addEventListener('click', toggleDark));

// ── TOAST ─────────────────────────────────────────────────────
export function showToast(msg, color) {
  const t = document.getElementById('toast');
  document.getElementById('toast-msg').textContent      = msg;
  document.getElementById('toast-dot').style.background = color;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3200);
}
