// ============================================================
//  Learn with Raj — script.js
//  Login: Firebase Auth  |  Notes, ratings and files: our API (/api)
// ============================================================

import { createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, updateProfile } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { api, auth, canLoginWithoutPopup, esc, plural, showToast } from "./shared.js";
import { showExtras } from "./extras.js";
import { loadRequests, render as renderRequests } from "./requests.js";
import { photosToPdf, shrinkPhoto } from "./photos.js";

const provider = new GoogleAuthProvider();

// ── STATE ─────────────────────────────────────────────────────
let currentUser    = null;
let isAdmin        = false; // only decides which buttons show: the server checks every request
let shownNotes     = [];
let shownPapers    = [];
let papersPage     = 1;
let latestPapers   = 0;
let answering      = null; // the request this upload answers
let currentPage    = 1;
let latestRequest  = 0;
let selectedFile   = null; // one PDF or text file, or else:
let photoPages     = [];   // photos that become one note
let addingPhotos   = false;
let currentSubject = '';
let currentSort    = 'newest';
let currentView    = '';
let askHistory     = [];
let askNote        = null;

// ── AUTH STATE ────────────────────────────────────────────────
onAuthStateChanged(auth, user => {
  currentUser = user;
  if (user) {
    document.getElementById('auth-buttons').style.display = 'none';
    document.getElementById('user-info').style.display    = 'flex';
    document.getElementById('upload-login-warn').style.display = 'none';
    document.getElementById('upload-form').style.display        = 'block';
  } else {
    document.getElementById('auth-buttons').style.display = 'flex';
    document.getElementById('user-info').style.display    = 'none';
    prepareGoogleLogin();
    document.getElementById('upload-login-warn').style.display = 'block';
    document.getElementById('upload-form').style.display        = 'none';
    currentView = '';
    document.querySelectorAll('.view-chip').forEach((c, i) => c.classList.toggle('active', i === 0));
  }
  document.getElementById('view-row').style.display = user ? 'flex' : 'none';
  // Another person may use this browser next, so the last conversation goes away.
  askHistory = [];
  document.getElementById('ask-log').replaceChildren();
  refreshAll(); // also the first load of the page
  loadMe();
});

async function loadMe() {
  const user = currentUser;
  showAdmin(false, 20);
  if (!user) return;
  try {
    const me = await api('/me');
    if (user === currentUser) showAdmin(me.admin, me.questionsPerDay);
  } catch(e) { console.error(e); }
}

function showAdmin(admin, questionsPerDay) {
  const changed = admin !== isAdmin;
  isAdmin = admin;
  document.getElementById('admin-link').style.display = admin ? '' : 'none';
  document.getElementById('ask-limit').textContent    = questionsPerDay;
  if (changed) { renderNotes(); renderPapers(); renderRequests(); }
}
window.isSiteOwner = () => isAdmin;

// ── AUTH MODAL ────────────────────────────────────────────────
window.openModal = function(type) {
  prepareGoogleLogin(); // does nothing when it is ready, and tries again when it failed
  const login = type === 'login';
  document.getElementById('modal-body').innerHTML = `
    <div class="modal-title">${login ? 'Log in' : 'Create your account'}</div>
    <div class="modal-sub">${login ? 'Upload, save and rate notes, and ask doubts.' : 'It is free. You need one to upload notes and ask doubts.'}</div>
    <button class="social-btn" onclick="loginGoogle()">Continue with Google</button>
    <div class="divider">or use your email</div>
    <form onsubmit="event.preventDefault(); ${login ? 'loginEmail()' : 'signupEmail()'}">
      ${login ? '' : `<div class="form-group">
        <label class="form-label" for="signup-name">Name, shown on your notes</label>
        <input class="form-input" id="signup-name" autocomplete="name" maxlength="80" required>
      </div>`}
      <div class="form-group">
        <label class="form-label" for="auth-email">Email</label>
        <input class="form-input" id="auth-email" type="email" autocomplete="email" required>
      </div>
      <div class="form-group">
        <label class="form-label" for="auth-pass">Password</label>
        <input class="form-input" id="auth-pass" type="password" autocomplete="${login ? 'current-password' : 'new-password'}" ${login ? '' : 'minlength="6"'} required>
      </div>
      <button class="btn btn-primary modal-main">${login ? 'Log in' : 'Create account'}</button>
    </form>
    <p id="auth-error" class="auth-error" role="alert"></p>
    <p class="auth-switch">${login
      ? `New here? <a href="#" onclick="event.preventDefault(); openModal('signup')">Create an account</a>`
      : `Have an account? <a href="#" onclick="event.preventDefault(); openModal('login')">Log in</a>`}</p>`;
  document.getElementById('auth-modal').classList.add('open');
};

function authMessage(err) {
  const messages = {
    'auth/invalid-credential':     'Wrong email or password. If you signed up with Google, use that button.',
    'auth/wrong-password':         'Wrong email or password.',
    'auth/user-not-found':         'Wrong email or password.',
    'auth/email-already-in-use':   'This email already has an account. Log in instead.',
    'auth/weak-password':          'Use at least 6 characters for the password.',
    'auth/invalid-email':          'Check the email address.',
    'auth/too-many-requests':      'Too many tries. Wait a few minutes and try again.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.',
    'auth/popup-blocked':          'Your browser blocked the Google window. Press the Google button once more. If that fails, allow pop-ups for this site or use your email.',
    'auth/popup-closed-by-user':   'The Google window was closed before you finished.',
    'auth/unauthorized-domain':    'Google login does not work at this address. Use learn-with-raj.vercel.app, or your email and password.',
  };
  if (!messages[err.code]) console.error(err);
  return messages[err.code] || 'Could not log you in. Please try again.';
}

window.loginEmail = async function() {
  const email = document.getElementById('auth-email').value.trim();
  const pass  = document.getElementById('auth-pass').value;
  try {
    await signInWithEmailAndPassword(auth, email, pass);
    closeModalDirect();
    showToast('Logged in successfully!', '#4ade80');
  } catch(e) {
    document.getElementById('auth-error').textContent = authMessage(e);
  }
};

window.signupEmail = async function() {
  const name  = document.getElementById('signup-name').value.trim();
  const email = document.getElementById('auth-email').value.trim();
  const pass  = document.getElementById('auth-pass').value;
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    await updateProfile(cred.user, { displayName: name });
    await cred.user.getIdToken(true); // the first token was made before the name was saved
    loadMe(); // saves the name
    closeModalDirect();
    showToast(`Welcome, ${name}!`, '#4ade80');
  } catch(e) {
    document.getElementById('auth-error').textContent = authMessage(e);
  }
};

// Browsers only allow the Google window for a few seconds after a click. On a computer, Firebase starts
// loading Google's script at that click, so a slow connection used up the time and the window was blocked.
// There is no public call to load it earlier. If a new Firebase version drops this one, login still works.
async function prepareGoogleLogin() {
  try { await auth._popupRedirectResolver?._initialize?.(auth); }
  catch { /* Firebase tries again at the click and reports what went wrong */ }
}

window.loginGoogle = async function() {
  try {
    await signInWithPopup(auth, provider);
    closeModalDirect();
    showToast('Logged in with Google!', '#4ade80');
  } catch(e) {
    if (e.code === 'auth/popup-blocked' && canLoginWithoutPopup) return loginGoogleFullPage();
    document.getElementById('auth-error').textContent = authMessage(e);
  }
};

// Leaves the site for Google's page and comes back, for browsers that block every new window.
async function loginGoogleFullPage() {
  document.getElementById('auth-error').textContent = 'Taking you to Google...';
  try { await signInWithRedirect(auth, provider); }
  catch(e) { document.getElementById('auth-error').textContent = authMessage(e); }
}

// Runs on every page load, and only finds something when the visitor just came back from Google.
getRedirectResult(auth).then(result => {
  if (result) showToast('Logged in with Google!', '#4ade80');
}).catch(e => {
  openModal('login');
  document.getElementById('auth-error').textContent = authMessage(e);
});

window.logoutUser = async function() {
  await signOut(auth);
  showToast('Logged out.', '#a09fc0');
};

// ── FILE HANDLING ─────────────────────────────────────────────
window.dragOver  = e => { e.preventDefault(); document.getElementById('drop-zone').classList.add('dragover'); };
window.dragLeave = ()  => document.getElementById('drop-zone').classList.remove('dragover');
window.dropFile  = e  => { e.preventDefault(); window.dragLeave(); handleFiles(e.dataTransfer.files); };

const MAX_PHOTOS = 40;

document.getElementById('camera-btn').addEventListener('click', () => document.getElementById('camera-input').click());
document.getElementById('file-btn').addEventListener('click', () => document.getElementById('file-input').click());
['camera-input', 'file-input'].forEach(id => document.getElementById(id).addEventListener('change', async e => {
  await handleFiles([...e.target.files]);
  e.target.value = ''; // so the same file can be chosen again
}));

async function handleFiles(files) {
  files = [...files];
  if (!files.length) return;
  if (addingPhotos) { showToast('Please wait until your photos are ready', '#fbbf24'); return; }

  const photos = files.filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name));
  if (!photos.length) {
    if (files.length > 1) { showToast('Add one PDF or text file at a time', '#fbbf24'); return; }
    clearFiles();
    selectedFile = files[0];
    showFiles();
    return;
  }
  if (photos.length < files.length) { showToast('Photos and other files cannot go in the same note', '#fbbf24'); return; }
  if (photoPages.length + photos.length > MAX_PHOTOS) { showToast(`One note can have ${MAX_PHOTOS} photos at most`, '#fbbf24'); return; }

  selectedFile = null;
  addingPhotos = true;
  try {
    // One at a time, because phones have little memory
    for (const [i, photo] of photos.entries()) {
      document.getElementById('upload-text').textContent = `Preparing photo ${i + 1} of ${photos.length}...`;
      const page = await shrinkPhoto(photo);
      photoPages.push({ ...page, url: URL.createObjectURL(page.blob) });
    }
  } catch(err) {
    showToast(err.message, '#fb7185');
  }
  addingPhotos = false;
  showFiles();
}

function clearFiles() {
  photoPages.forEach(page => URL.revokeObjectURL(page.url));
  photoPages   = [];
  selectedFile = null;
}

function showFiles() {
  const count = photoPages.length;
  document.getElementById('upload-text').textContent = count ? `${plural(count, 'photo')} ready`
    : selectedFile ? `Selected: ${selectedFile.name}` : 'Add your notes';
  document.getElementById('camera-btn').textContent  = count ? 'Take another photo' : 'Take photos';
  document.getElementById('photo-pages').innerHTML   = photoPages.map((page, i) => `
    <li><img src="${page.url}" alt=""><span>Page ${i + 1}</span>
      <button type="button" data-page="${i}" aria-label="Remove page ${i + 1}">✕</button></li>`).join('');
}

document.getElementById('photo-pages').addEventListener('click', e => {
  const button = e.target.closest('button');
  if (!button || addingPhotos) return;
  const [page] = photoPages.splice(Number(button.dataset.page), 1);
  URL.revokeObjectURL(page.url);
  showFiles();
});

// Photos become one file named after the note
async function fileToUpload(title) {
  if (!photoPages.length) return selectedFile;
  const name = title.replace(/[\\/:*?"<>|.\s]+/g, ' ').trim().slice(0, 80) || 'notes';
  return photoPages.length === 1
    ? new File([photoPages[0].blob], `${name}.jpg`, { type: 'image/jpeg' })
    : photosToPdf(photoPages, `${name}.pdf`);
}

// ── UPLOAD NOTE ───────────────────────────────────────────────
window.uploadNote = async function() {
  if (!currentUser) { openModal('signup'); return; }
  if (addingPhotos) { showToast('Please wait until your photos are ready', '#fbbf24'); return; }
  if (!selectedFile && !photoPages.length) { showToast('Please add a photo or a file', '#fbbf24'); return; }

  const title   = document.getElementById('note-title').value.trim();
  const subject = isNewSubject() ? document.getElementById('new-subject').value.trim() : document.getElementById('note-subject').value;
  const topic   = document.getElementById('note-topic').value.trim();
  const uni     = document.getElementById('note-university').value.trim();
  const sem     = document.getElementById('note-semester').value;
  const desc    = document.getElementById('note-desc').value.trim();
  const video   = document.getElementById('note-video').value.trim();
  const tagsRaw = document.getElementById('note-tags').value.trim();
  const tags    = tagsRaw ? tagsRaw.split(',').map(t => t.trim()).filter(Boolean) : [];

  const paper   = isPaper();
  const year    = Number(document.getElementById('note-year').value.trim());

  if (!title && !paper) { showToast('Please enter a title', '#fbbf24'); return; }
  if (!subject) { showToast(isNewSubject() ? 'Please type the new subject' : 'Please select a subject', '#fbbf24'); return; }
  if (!topic && !paper) { showToast('Please enter a topic', '#fbbf24'); return; }
  if (paper && !uni) { showToast('Please enter the university', '#fbbf24'); return; }
  if (paper && !/^\d{4}$/.test(year)) { showToast('Please enter the year of the exam, such as 2024', '#fbbf24'); return; }

  const btn = document.getElementById('publish-btn');
  btn.textContent = 'Uploading...';
  btn.disabled = true;

  try {
    // Get an upload link, send the file to it, then publish the note
    const file   = await fileToUpload(title || `${subject} ${year}`);
    const upload = await api('/uploads', { method: 'POST', body: { fileName: file.name, size: file.size } });
    const sent   = await fetch(upload.url, { method: 'PUT', headers: { 'Content-Type': upload.mime }, body: file });
    if (!sent.ok) throw new Error('The file could not be sent. Please try again.');

    await api('/notes', { method: 'POST', body: {
      uploadId: upload.uploadId, title, subject, topic: paper ? '' : topic,
      kind: paper ? 'paper' : 'note', examYear: paper ? year : undefined, requestId: answering?.id,
      university: uni, semester: sem, description: desc, videoLink: video, tags
    } });

    showToast(paper ? 'Paper published! Everyone can find it now.' : 'Notes published! Everyone can find them now.', '#4ade80');

    // Reset form
    ['note-title','note-topic','note-university','note-desc','note-tags','note-video','note-year'].forEach(id => document.getElementById(id).value = '');
    document.getElementById('note-subject').value  = '';
    document.getElementById('new-subject').value   = '';
    showNewSubject();
    document.getElementById('note-semester').value = '';
    clearFiles();
    showFiles();
    setKind('note');
    setAnswering(null);

    refreshAll();

  } catch(err) {
    console.error(err);
    showToast('Upload failed: ' + err.message, '#fb7185');
  }

  btn.textContent = 'Publish notes';
  btn.disabled = false;
};

// ── LOAD NOTES ────────────────────────────────────────────────
async function loadNotes(page = 1) {
  const request = ++latestRequest;
  const more    = document.getElementById('load-more');
  more.disabled = true;

  try {
    const params = new URLSearchParams({
      q: document.getElementById('main-search').value.trim(),
      subject: currentSubject, sort: currentSort, view: currentView, page
    });
    const data = await api(`/notes?${params}`);
    if (request !== latestRequest) return; // a newer search has started

    currentPage = page;
    const seen  = new Set(shownNotes.map(n => n.id));
    shownNotes  = page === 1 ? data.notes : [...shownNotes, ...data.notes.filter(n => !seen.has(n.id))];
    document.getElementById('loading-notes').style.display = 'none';
    document.getElementById('no-notes-text').textContent = currentView === 'saved' ? 'You have not saved any notes here yet.'
      : currentView === 'mine' ? 'You have not uploaded any notes here yet.' : 'No notes found.';
    document.getElementById('no-notes').style.display      = shownNotes.length ? 'none' : 'block';
    document.getElementById('notes-grid').style.display    = shownNotes.length ? 'grid' : 'none';
    document.getElementById('results-count').textContent   = data.total
      ? `Showing ${shownNotes.length} of ${data.total} note${data.total!==1?'s':''}` : 'No notes found';
    more.style.display = data.hasMore ? 'block' : 'none';
    renderNotes();
  } catch(e) {
    if (request !== latestRequest) return;
    console.error(e);
    document.getElementById('loading-notes').style.display = 'none';
    document.getElementById('results-count').textContent   = `Could not load notes. ${e.message}`;
  } finally {
    if (request === latestRequest) more.disabled = false;
  }
}

window.loadMore = () => loadNotes(currentPage + 1);

function refreshAll() {
  loadNotes();
  loadPapers();
  loadUniversities();
  loadRequests();
  loadSubjects();
  loadStats();
  loadLeaderboard();
}

// ── SUBJECTS ──────────────────────────────────────────────────
// Fills the filter row and the upload form. Students can add subjects, so the list comes from the server.
async function loadSubjects() {
  let subjects;
  try { subjects = await api('/subjects'); }
  catch(e) { console.error(e); return; }

  const chips = subjects.map(s => `<button class="chip filter-chip" data-filter="${esc(s)}">${esc(s)}</button>`);
  document.getElementById('subject-row').innerHTML = `<button class="chip filter-chip" data-filter="">All subjects</button>${chips.join('')}`;
  // The last note of the chosen subject may be gone, and the subject with it.
  if (currentSubject && !subjects.includes(currentSubject)) filterBySubject('');
  else markSubject();

  const select  = document.getElementById('note-subject');
  const addNew  = document.getElementById('new-subject-option');
  const chosen  = select.selectedOptions[0];
  const keep    = chosen === addNew ? null : select.value;
  [...select.options].slice(1).forEach(o => { if (o !== addNew) o.remove(); });
  addNew.before(...subjects.map(s => new Option(s, s)));
  if (keep !== null) select.value = subjects.includes(keep) ? keep : '';

  document.getElementById('subject-names').replaceChildren(...subjects.map(s => new Option(s, s)));
  fillFilter('paper-subject', subjects);
}

function isNewSubject() {
  return document.getElementById('new-subject-option').selected;
}

function showNewSubject() {
  document.getElementById('new-subject').hidden = !isNewSubject();
}

document.getElementById('note-subject').addEventListener('change', () => {
  showNewSubject();
  if (isNewSubject()) document.getElementById('new-subject').focus();
});

// ── PREVIOUS YEAR PAPERS ──────────────────────────────────────
async function loadPapers(page = 1) {
  const request = ++latestPapers;
  try {
    const params = new URLSearchParams({
      kind: 'paper', sort: 'year', page,
      university: document.getElementById('paper-university').value,
      subject: document.getElementById('paper-subject').value,
    });
    const data = await api(`/notes?${params}`);
    if (request !== latestPapers) return; // a newer filter has started
    const seen  = new Set(shownPapers.map(n => n.id));
    shownPapers = page === 1 ? data.notes : [...shownPapers, ...data.notes.filter(n => !seen.has(n.id))];
    papersPage  = page;
    document.getElementById('papers-more').hidden = !data.hasMore;
    document.getElementById('no-papers').hidden   = shownPapers.length > 0;
    renderPapers();
  } catch(e) {
    console.error(e);
    if (request === latestPapers) showToast(`Could not load papers. ${e.message}`, '#fb7185');
  }
}

function renderPapers() {
  document.getElementById('papers-grid').innerHTML = shownPapers.map(noteCard).join('');
}

async function loadUniversities() {
  try {
    const names = await api('/universities');
    fillFilter('paper-university', names);
    document.getElementById('university-names').replaceChildren(...names.map(name => new Option(name, name)));
  } catch(e) { console.error(e); }
}

// Keeps the first option ("All ...") and the current choice
function fillFilter(id, names) {
  const select = document.getElementById(id);
  const keep   = select.value;
  select.replaceChildren(select.options[0], ...names.map(name => new Option(name, name)));
  select.value = names.includes(keep) ? keep : '';
  if (select.value !== keep) loadPapers(); // the last paper of that choice is gone
}

['paper-university', 'paper-subject'].forEach(id => document.getElementById(id).addEventListener('change', () => loadPapers()));
document.getElementById('papers-more').addEventListener('click', () => loadPapers(papersPage + 1));
document.getElementById('add-paper').addEventListener('click', () => {
  setKind('paper');
  document.getElementById('upload').scrollIntoView();
});

// ── WHAT IS BEING UPLOADED ────────────────────────────────────
const isPaper = () => document.querySelector('[name="note-kind"]:checked').value === 'paper';

function setKind(kind) {
  document.querySelector(`[name="note-kind"][value="${kind}"]`).checked = true;
  showKind();
}
function showKind() { document.getElementById('upload-form').classList.toggle('is-paper', isPaper()); }
document.querySelectorAll('[name="note-kind"]').forEach(radio => radio.addEventListener('change', showKind));
showKind(); // the browser may bring back an earlier choice after a refresh

function setAnswering(request) {
  answering = request;
  document.getElementById('answering').hidden = !request;
  document.getElementById('answering-title').textContent = request ? `Answering the request: ${request.title}` : '';
}
document.getElementById('answering-clear').addEventListener('click', () => setAnswering(null));

window.answerRequest = function(request) {
  if (!currentUser) { openModal('login'); return; }
  setAnswering(request);
  document.getElementById('note-title').value = request.title;
  const select = document.getElementById('note-subject');
  const known  = [...select.options].find(o => o.value && o.value.toLowerCase() === request.subject.toLowerCase());
  if (known) select.value = known.value;
  else if (request.subject) {
    document.getElementById('new-subject-option').selected = true;
    document.getElementById('new-subject').value = request.subject;
  } else select.value = '';
  showNewSubject();
  document.getElementById('upload').scrollIntoView();
};

// ── STATS ─────────────────────────────────────────────────────
async function loadStats() {
  try {
    const stats = await api('/stats');
    animateCount('s1', stats.notes);
    animateCount('s2', stats.subjects);
    animateCount('s3', stats.downloads);
  } catch(e) { console.error(e); }
}

// ── LEADERBOARD ───────────────────────────────────────────────
async function loadLeaderboard() {
  let data;
  try {
    data = await api('/leaderboard');
  } catch(e) {
    console.error(e);
    renderLeaderboard([], 'uploaders-list', 'Could not load. Please try again later.');
    renderLeaderboard([], 'helpful-list', 'Could not load. Please try again later.');
    return;
  }

  renderLeaderboard(data.uploaders.map(u => ({ name: u.name, sub: plural(u.uploads, 'note') })), 'uploaders-list', 'Nobody has uploaded yet. Be the first.');
  renderLeaderboard(data.notes.map(n => ({ name: n.title, sub: plural(n.downloads, 'download') })), 'helpful-list', 'Notes show up here once they are uploaded.');
}

function renderLeaderboard(list, containerId, emptyText) {
  document.getElementById(containerId).innerHTML = list.length
    ? list.map(item => `<li><span class="rank-name">${esc(item.name)}</span><span class="rank-sub">${esc(item.sub)}</span></li>`).join('')
    : `<li class="none">${esc(emptyText)}</li>`;
}

// ── FILTER & SORT ─────────────────────────────────────────────
function fileKind(mime) {
  return mime === 'application/pdf' ? 'PDF' : mime.startsWith('image/') ? 'Image' : 'Text';
}

function renderNotes() {
  document.getElementById('notes-grid').innerHTML = shownNotes.map(noteCard).join('');
}

const findShown = id => shownNotes.find(n => n.id === id) ?? shownPapers.find(n => n.id === id);

function noteCard(n) {
    const mine = currentUser?.uid === n.authorId;
    return `
    <article class="note-card" data-subject="${esc(n.subject)}">
      <button class="note-cover" onclick="openNote('${n.id}')">
        <span class="note-label">
          ${n.pinned ? '<span class="note-pin">Pinned</span>' : ''}
          ${n.kind === 'paper' ? `<span class="note-pin">Paper ${n.examYear}</span>` : ''}
          <span class="note-title hand">${esc(n.title)}</span>
          <span class="note-line"><b>Subject</b>${esc(n.subject)}</span>
          ${n.topic ? `<span class="note-line"><b>Topic</b>${esc(n.topic)}</span>` : ''}
          <span class="note-line"><b>By</b>${esc(n.author)}</span>
          ${n.university ? `<span class="note-line"><b>College</b>${esc(n.university)}</span>` : ''}
        </span>
      </button>
      <div class="note-facts">
        <span>${n.ratingCount ? `<span class="stars" aria-hidden="true">★</span> ${n.stars.toFixed(1)}` : 'Not rated yet'}</span>
        <span>${fileKind(n.mime)}, ${plural(n.downloads, 'download')}</span>
      </div>
      <div class="note-actions">
        ${n.videoId ? `<button class="link-btn" aria-label="Watch the video" onclick="openNote('${n.id}')">Video</button>` : ''}
        <button class="link-btn" onclick="downloadNote('${n.id}',event)">Download</button>
        ${n.commentCount ? `<button class="link-btn" onclick="openNote('${n.id}')">${plural(n.commentCount, 'comment')}</button>` : ''}
        <button class="link-btn" onclick="toggleSave('${n.id}',event)">${n.saved ? 'Unsave' : 'Save'}</button>
        ${mine || isAdmin ? `<button class="link-btn danger" onclick="deleteNote('${n.id}',event)">Delete</button>` : ''}
      </div>
    </article>`;
}

let searchTimer;
window.filterNotes = function() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadNotes, 250); // wait for a pause in typing
};

window.searchFromHero = function(e) {
  e.preventDefault();
  document.getElementById('main-search').value = document.getElementById('hero-search').value;
  loadNotes();
  document.getElementById('search').scrollIntoView();
};

window.browseSubject = function(subject) {
  filterBySubject(subject);
  document.getElementById('search').scrollIntoView();
};

function filterBySubject(subject) {
  currentSubject = subject;
  markSubject();
  filterNotes();
}

function markSubject() {
  document.querySelectorAll('.filter-chip').forEach(c => c.classList.toggle('active', c.dataset.filter === currentSubject));
}

document.getElementById('subject-row').addEventListener('click', e => {
  const chip = e.target.closest('.filter-chip');
  if (chip) filterBySubject(chip.dataset.filter);
});

window.showView = function(el, view) {
  document.querySelectorAll('.view-chip').forEach(c => c.classList.remove('active'));
  el.classList.add('active');
  currentView = view;
  loadNotes();
};

window.sortNotes = function(val) { currentSort = val; filterNotes(); };

// ── DOWNLOAD ──────────────────────────────────────────────────
window.downloadNote = async function(id, e) {
  e.stopPropagation();
  const tab = window.open('', '_blank'); // opened now, because browsers block tabs opened after a wait
  try {
    const { url } = await api(`/notes/${id}/download`, { method: 'POST' });
    if (tab) { tab.opener = null; tab.location = url; } else window.location = url;
    showToast('Download started!', '#4ade80');
    refreshAll();
  } catch(err) {
    tab?.close();
    showToast(err.message, '#fb7185');
  }
};

// ── RATING ────────────────────────────────────────────────────
window.rateNote = async function(id, stars) {
  if (!currentUser) { openModal('login'); return; }
  try {
    await api(`/notes/${id}/rating`, { method: 'PUT', body: { stars } });
    showToast(`You rated this ${stars} out of 5.`, '#fbbf24');
    openNote(id);
    loadNotes();
    loadPapers();
  } catch(err) { showToast(err.message, '#fb7185'); }
};

// ── SAVE FOR LATER ────────────────────────────────────────────
window.toggleSave = async function(id, e) {
  e.stopPropagation();
  if (!currentUser) { showToast('Log in to save notes', '#fbbf24'); return; }
  const note = findShown(id);
  try {
    await api(`/notes/${id}/save`, { method: note.saved ? 'DELETE' : 'PUT' });
    showToast(note.saved ? 'Removed from saved.' : 'Saved for later!', '#2dd4bf');
    loadNotes();
    loadPapers();
  } catch(err) { showToast(err.message, '#fb7185'); }
};

// ── NOTE DETAILS ──────────────────────────────────────────────
window.openNote = async function(id) {
  let n;
  try { n = await api(`/notes/${encodeURIComponent(id)}`); }
  catch(err) { showToast(err.message, '#fb7185'); return; }

  const facts = [
    ['Subject', n.subject], ['Year', n.examYear], ['Topic', n.topic], ['By', n.author], ['College', n.university], ['Semester', n.semester],
    ['Shared', new Date(n.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })],
    ['File', `${fileKind(n.mime)}, ${plural(n.downloads, 'download')}`],
    ['Rating', n.ratingCount ? `${n.stars.toFixed(1)} out of 5, from ${plural(n.ratingCount, 'student')}` : 'Not rated yet'],
    ['Tags', n.tags.join(', ')],
  ].filter(([, value]) => value);
  const mine = currentUser?.uid === n.authorId;
  document.getElementById('modal-body').innerHTML = `
    <div class="modal-title hand">${esc(n.title)}</div>
    ${n.description ? `<div class="detail-desc">${esc(n.description)}</div>` : ''}
    ${n.videoId ? `<iframe class="detail-video" src="https://www.youtube-nocookie.com/embed/${esc(n.videoId)}" title="Video that explains these notes"
        referrerpolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>
      <a class="link-btn" href="https://www.youtube.com/watch?v=${esc(n.videoId)}" target="_blank" rel="noopener">Open on YouTube</a>` : ''}
    <dl class="detail-facts">${facts.map(([label, value]) => `<dt>${label}</dt><dd>${esc(value)}</dd>`).join('')}</dl>
    ${mine ? '' : `<div class="rate-row"><span>Rate these notes</span>${[1,2,3,4,5].map(i =>
      `<button onclick="rateNote('${n.id}',${i})" aria-label="${i} out of 5">★</button>`).join('')}</div>`}
    <div class="detail-actions">
      <button class="btn btn-primary" onclick="downloadNote('${n.id}',event)">Download</button>
      <button class="btn btn-ghost" id="detail-link">Copy link</button>
    </div>
    <div id="detail-extras"></div>`;
  const askAbout = () => {
    askNote    = { id: n.id };
    askHistory = [];
    document.getElementById('ask-log').replaceChildren();
    document.getElementById('ask-note-title').textContent = `Asking about: ${n.title}`;
    document.getElementById('ask-note').style.display = 'flex';
    closeModalDirect();
    document.getElementById('ask').scrollIntoView({ behavior: 'smooth' });
    document.getElementById('ask-input').focus({ preventScroll: true });
  };
  showExtras(document.getElementById('detail-extras'), n, {
    thinking: showThinking, onAsk: askAbout, onComment: () => { loadNotes(); loadPapers(); },
  });
  document.getElementById('detail-link').addEventListener('click', async () => {
    const link = `${location.origin}/?note=${n.id}`;
    try { await navigator.clipboard.writeText(link); showToast('Link copied!', '#2dd4bf'); }
    catch { showToast(link, '#2dd4bf'); }
  });
  document.getElementById('auth-modal').classList.add('open');
};

// ── ASK AI ────────────────────────────────────────────────────
function addAskMessage(role, text) {
  const el = document.createElement('div');
  el.className   = `ask-msg ${role}`;
  el.textContent = text;
  const log = document.getElementById('ask-log');
  log.append(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

// A pen that scribbles on the ruled line until the answer replaces it
function showThinking(el) {
  const path = 'M4 27' + ' c9 -1 13 -17 7 -17 s-7 17 3 17'.repeat(9) + ' c5 0 8 -2 12 -4';
  el.innerHTML = `Thinking <span class="scribble" aria-hidden="true">
    <svg width="122" height="36"><path d="${path}" pathLength="1"/></svg>
    <svg class="pen" width="26" height="26" viewBox="0 0 26 26"><path d="M0 26 3 17 19 1 25 7 9 23Z"/></svg></span>`;
  el.querySelector('.pen').style.offsetPath = `path('${path}')`;
}

window.clearAskNote = function() {
  askNote = null;
  document.getElementById('ask-note').style.display = 'none';
};

window.askDoubt = async function(e) {
  e.preventDefault();
  if (!currentUser) { openModal('login'); return; }
  const input    = document.getElementById('ask-input');
  const btn      = document.getElementById('ask-btn');
  const question = input.value.trim();
  if (!question || btn.disabled) return;

  const history  = askHistory; // logging out or switching note starts a new list
  btn.disabled   = true;
  input.value    = '';
  const asked    = addAskMessage('student', question);
  const reply    = addAskMessage('helper', '');
  showThinking(reply);
  reply.scrollIntoView({ block: 'nearest' });
  try {
    const { answer, left } = await api('/ask', { method: 'POST', body: { question, history: history.slice(-6), noteId: askNote?.id }, timeout: 58_000 });
    reply.textContent = answer;
    asked.scrollIntoView({ block: 'nearest' });
    history.push({ role: 'student', text: question }, { role: 'helper', text: answer });
    if (left <= 5) showToast(`${left} AI use${left!==1?'s':''} left today`, '#fbbf24');
  } catch(err) {
    asked.remove();
    reply.remove();
    input.value = question;
    showToast(err.message, '#fb7185');
  } finally {
    btn.disabled = false;
  }
};

// ── DELETE ────────────────────────────────────────────────────
window.deleteNote = async function(id, e) {
  e.stopPropagation();
  const note   = findShown(id);
  const others = note && note.authorId !== currentUser?.uid;
  if (!confirm(`Delete ${others ? `"${note.title}" by ${note.author}` : 'this note'}? This cannot be undone.`)) return;
  try {
    await api(`/notes/${id}`, { method: 'DELETE' });
    showToast('Note deleted.', '#a09fc0');
    refreshAll();
  } catch(err) { showToast(err.message, '#fb7185'); }
};

// ── MODAL ─────────────────────────────────────────────────────
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModalDirect(); });

window.closeModal = function(e) {
  if (e.target.id === 'auth-modal') closeModalDirect();
};
window.closeModalDirect = function() {
  document.getElementById('auth-modal').classList.remove('open');
  document.querySelector('.detail-video')?.remove(); // or the video keeps playing
};

// ── ANIMATE COUNTER ───────────────────────────────────────────
function animateCount(id, target) {
  let cur = 0;
  const step = Math.max(1, Math.ceil(target / 60));
  const t = setInterval(() => {
    cur = Math.min(cur + step, target);
    document.getElementById(id).textContent = cur.toLocaleString();
    if (cur >= target) clearInterval(t);
  }, 20);
}

// ── INIT ──────────────────────────────────────────────────────
// Notes load once Firebase says who is logged in (see AUTH STATE).
const sharedNote = new URLSearchParams(location.search).get('note');
if (sharedNote) auth.authStateReady().then(() => openNote(sharedNote));
