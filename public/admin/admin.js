// ============================================================
//  Learn with Raj — admin.js
//  The site owner's page. The server checks the login on every
//  request, so nobody else can load or change anything here.
// ============================================================

import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { api, auth, esc, plural, showToast } from "/shared.js";

const $ = id => document.getElementById(id);
let author = null; // the user whose notes are listed, or null for everyone

// ── LOGIN ─────────────────────────────────────────────────────
onAuthStateChanged(auth, async user => {
  $('admin-content').hidden = true;
  $('admin-message').hidden = false;
  if (!user) return showMessage('Log in on the main site first, then open this page again.');
  try {
    const me = await api('/me');
    if (user !== auth.currentUser) return;
    if (!me.admin) return showMessage('This page is only for the site owner.');
    $('admin-message').hidden = true;
    $('admin-content').hidden = false;
    refresh();
  } catch(err) { showMessage(err.message); }
});

function showMessage(text) { $('admin-message').textContent = text; }

// ── NUMBERS ───────────────────────────────────────────────────
async function loadFigures() {
  try {
    const s = await api('/admin/stats');
    $('figures').innerHTML = [
      ['Users', s.users], ['Blocked users', s.blocked], ['Notes', s.notes], ['Reported notes', s.reported], ['Downloads', s.downloads],
      ['AI questions', s.questions], ['AI questions today', s.questionsToday],
    ].map(([label, value]) => `<div><dt>${label}</dt><dd>${value.toLocaleString()}</dd></div>`).join('');
  } catch(err) { showToast(err.message, '#fb7185'); }
}

// ── LISTS ─────────────────────────────────────────────────────
// A searchable list with a "Load more" button. `fetchPage` returns { items, hasMore }.
function makeList(name, fetchPage, renderRow, emptyText) {
  const box = $(`${name}-list`), more = $(`${name}-more`), search = $(`${name}-search`);
  let items = [], page = 1, latest = 0, timer;

  async function load(nextPage = 1) {
    const request = ++latest;
    more.disabled = true;
    try {
      const data = await fetchPage(search.value.trim(), nextPage);
      if (request !== latest) return; // a newer search has started
      const seen = new Set(items.map(i => i.id));
      items = nextPage === 1 ? data.items : [...items, ...data.items.filter(i => !seen.has(i.id))];
      page  = nextPage;
      box.innerHTML = items.map(renderRow).join('') || `<p class="empty">${emptyText}</p>`;
      more.hidden   = !data.hasMore;
    } catch(err) {
      if (request === latest) showToast(err.message, '#fb7185');
    } finally {
      if (request === latest) more.disabled = false;
    }
  }

  more.addEventListener('click', () => load(page + 1));
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
  box.addEventListener('click', e => runAction(e, items));
  return load;
}

async function runAction(e, items) {
  const button = e.target.closest('[data-action]');
  if (!button) return;
  const item = items.find(i => i.id === button.dataset.id);
  button.disabled = true;
  try { await actions[button.dataset.action](item); }
  catch(err) { showToast(err.message, '#fb7185'); }
  button.disabled = false;
}

const date   = value => new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' });
const action = (name, id, text, style = '') => `<button class="link-btn ${style}" data-action="${name}" data-id="${esc(id)}">${text}</button>`;

const loadNotes = makeList('notes', async (q, page) => {
  const data = await api(`/notes?${new URLSearchParams({ q, page, kind: 'all', author: author?.id ?? '' })}`);
  return { items: data.notes, hasMore: data.hasMore };
}, n => `
  <div class="admin-row">
    <div class="admin-main">
      <b>${esc(n.title)}</b>
      <span>${n.pinned ? 'Pinned. ' : ''}${n.kind === 'paper' ? `Paper ${n.examYear}. ` : ''}${esc(n.subject)}, by ${esc(n.author)}, ${date(n.createdAt)}, ${plural(n.downloads, 'download')}</span>
    </div>
    <div class="admin-actions">
    ${action('openNote', n.id, 'Open')}
    ${n.pinned ? action('unpin', n.id, 'Unpin') : action('pin', n.id, 'Pin to top')}
    ${action('deleteNote', n.id, 'Delete', 'danger')}
    </div>
  </div>`, 'No notes found.');

const loadUsers = makeList('users', async (q, page) => {
  const data = await api(`/admin/users?${new URLSearchParams({ q, page })}`);
  return { items: data.users, hasMore: data.hasMore };
}, u => `
  <div class="admin-row">
    <div class="admin-main">
      <b>${esc(u.name)}</b>${u.you ? ' (you)' : ''}
      ${u.blocked ? '<span class="flag">Blocked</span>' : ''}
      <span>First seen ${date(u.createdAt)}, ${plural(u.notes, 'note')}, ${plural(u.questions, 'AI question')}</span>
    </div>
    <div class="admin-actions">
    ${u.notes ? action('showNotes', u.id, 'See notes') : ''}
    ${u.you ? '' : u.blocked ? action('unblock', u.id, 'Unblock') : action('block', u.id, 'Block', 'danger')}
    </div>
  </div>`, 'No users found.');

const REASONS = { wrong: 'Wrong content', copied: 'Copied', unreadable: 'Cannot be read', other: 'Other' };
let reported = [];

async function loadReports() {
  try {
    reported = await api('/admin/reports');
    $('reports-list').innerHTML = reported.map(n => `
      <div class="admin-row">
        <div class="admin-main">
          <b>${esc(n.title)}</b>
          <span>${esc(n.subject)}, by ${esc(n.author)}, ${plural(n.count, 'report')}</span>
          ${n.reports.map(r => `<span><span class="flag">${REASONS[r.reason] ?? 'Other'}</span>${r.details ? `${esc(r.details)} ` : ''}(from ${esc(r.by)})</span>`).join('')}
        </div>
        <div class="admin-actions">
        ${action('openNote', n.id, 'Open')}
        ${action('keepNote', n.id, 'Keep')}
        ${action('deleteNote', n.id, 'Delete', 'danger')}
        </div>
      </div>`).join('') || '<p class="empty">No reports. All good.</p>';
  } catch(err) { showToast(err.message, '#fb7185'); }
}
$('reports-list').addEventListener('click', e => runAction(e, reported));

function refresh() {
  loadFigures();
  loadReports();
  loadNotes();
  loadUsers();
}

function showAuthor(user) {
  author = user;
  $('author-filter').hidden = !user;
  $('author-name').textContent = user ? `Notes by ${user.name}` : '';
  $('notes-search').value = '';
  loadNotes();
}
$('author-clear').addEventListener('click', () => showAuthor(null));

// ── ACTIONS ───────────────────────────────────────────────────
async function change(method, path, message) {
  await api(path, { method });
  showToast(message, '#4ade80');
  refresh();
}

const userPath = u => `/admin/users/${encodeURIComponent(u.id)}/block`;
const actions = {
  openNote:  n => { window.open(`/?note=${n.id}`, '_blank', 'noopener'); },
  pin:       n => change('PUT', `/admin/notes/${n.id}/pin`, 'Pinned to the top.'),
  unpin:     n => change('DELETE', `/admin/notes/${n.id}/pin`, 'Unpinned.'),
  keepNote:  n => change('DELETE', `/admin/notes/${n.id}/reports`, 'Kept. Its reports are cleared.'),
  deleteNote: n => confirm(`Delete "${n.title}" by ${n.author}? This cannot be undone.`)
    && change('DELETE', `/notes/${n.id}`, 'Note deleted.'),
  showNotes: u => { showAuthor(u); $('notes-heading').scrollIntoView(); },
  block:     u => confirm(`Block ${u.name}? You can unblock them later.`) && change('PUT', userPath(u), `${u.name} is blocked.`),
  unblock:   u => change('DELETE', userPath(u), `${u.name} is unblocked.`),
};
