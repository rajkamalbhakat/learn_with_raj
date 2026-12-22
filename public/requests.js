// ============================================================
//  Learn with Raj — requests.js
//  Students ask for notes they need, and others upload them
// ============================================================

import { requestSubjectPicker, requestUniversityPicker } from "./pickers.js";
import { api, auth, esc, showToast } from "./shared.js";

const list = document.getElementById('requests-list');
const more = document.getElementById('requests-more');
const form = document.getElementById('request-form');
let shown = [], page = 1, latest = 0;

const error = err => showToast(err.message, '#fb7185');

export async function loadRequests(next = 1) {
  const request = ++latest;
  try {
    const data = await api(`/requests?page=${next}`);
    if (request !== latest) return; // a newer load has started
    const seen = new Set(shown.map(r => r.id));
    shown = next === 1 ? data.requests : [...shown, ...data.requests.filter(r => !seen.has(r.id))];
    page  = next;
    more.hidden = !data.hasMore;
    render();
  } catch(err) {
    if (request === latest) list.innerHTML = `<p class="empty">Could not load requests. ${esc(err.message)}</p>`;
  }
}

export function render() {
  list.innerHTML = shown.map(r => `
    <div class="request" data-id="${r.id}">
      <div class="request-main">
        <b>${esc(r.title)}</b>
        ${r.details ? `<p>${esc(r.details)}</p>` : ''}
        <span>${[r.subject, r.university].filter(Boolean).map(name => `${esc(name)}, `).join('')}asked by ${esc(r.author)} on ${new Date(r.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
      </div>
      <div class="request-actions">
        ${r.noteId ? '<button class="btn btn-ghost" data-do="open">See the notes</button>'
          : '<button class="btn btn-ghost" data-do="answer">Upload these</button>'}
        ${r.mine || window.isSiteOwner() ? '<button class="link-btn danger" data-do="delete">Delete</button>' : ''}
      </div>
    </div>`).join('') || '<p class="empty">Nobody is waiting for notes right now.</p>';
}

more.addEventListener('click', () => loadRequests(page + 1));

list.addEventListener('click', async e => {
  const button = e.target.closest('[data-do]');
  if (!button) return;
  const request = shown.find(r => r.id === button.closest('.request').dataset.id);
  if (button.dataset.do === 'open') window.openNote(request.noteId);
  if (button.dataset.do === 'answer') window.answerRequest(request);
  if (button.dataset.do === 'delete' && confirm('Delete this request?')) {
    try { await api(`/requests/${request.id}`, { method: 'DELETE' }); loadRequests(); window.refreshNames(); }
    catch(err) { error(err); }
  }
});

form.addEventListener('submit', async e => {
  e.preventDefault();
  if (!auth.currentUser) { window.openModal('login'); return; }
  const button = form.querySelector('button');
  const value  = id => document.getElementById(id).value;
  button.disabled = true;
  try {
    await api('/requests', { method: 'POST', body: { title: value('request-title'), subject: requestSubjectPicker.value(), university: requestUniversityPicker.value(), details: value('request-details') } });
    form.reset();
    requestSubjectPicker.set('');
    requestUniversityPicker.set('');
    window.refreshNames();
    showToast('Your request is up. Check back for an answer.', '#4ade80');
    loadRequests();
  } catch(err) { error(err); }
  button.disabled = false;
});
