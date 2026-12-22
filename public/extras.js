// ============================================================
//  Learn with Raj — extras.js
//  The lower part of an open note: summary, quiz, comments and reports
// ============================================================

import { api, auth, esc, showToast } from "./shared.js";

const AI_TIMEOUT = 58_000; // reading a whole file takes the AI longer than a plain question

const REASONS = [
  ['wrong', 'The content is wrong'], ['copied', 'It is copied from someone else'],
  ['unreadable', 'It cannot be read or opened'], ['other', 'Something else'],
];

const date  = value => new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' });
const error = err => showToast(err.message, '#fb7185');

function loggedIn() {
  if (auth.currentUser) return true;
  window.openModal('login');
  return false;
}

// `box` is an empty element inside the open note. Everything here works inside it only.
export function showExtras(box, note, { thinking, onAsk, onComment }) {
  const mine = auth.currentUser?.uid === note.authorId;
  box.innerHTML = `
    <section class="detail-part">
      <h3>Study with AI</h3>
      <div class="detail-buttons">
        <button class="btn btn-ghost" data-do="ask">Ask a doubt</button>
        <button class="btn btn-ghost" data-do="summary">Short summary</button>
        <button class="btn btn-ghost" data-do="quiz">Quiz me</button>
      </div>
      <div class="ai-result" aria-live="polite" hidden></div>
    </section>
    <section class="detail-part">
      <h3>Comments</h3>
      <form class="comment-form">
        <textarea class="form-textarea" maxlength="1000" required aria-label="Your comment" placeholder="Ask the uploader something, or say thanks"></textarea>
        <button class="btn btn-ghost">Post comment</button>
      </form>
      <div class="comments"></div>
      <button class="link-btn" data-do="more" hidden>Older comments</button>
    </section>
    ${mine ? '' : `<section class="detail-part">
      <button class="link-btn danger" data-do="report">Report this note</button>
      <form class="report-form" hidden>
        ${REASONS.map(([value, label]) => `<label><input type="radio" name="reason" value="${value}" required> ${label}</label>`).join('')}
        <textarea class="form-textarea" maxlength="500" aria-label="Details" placeholder="What is wrong? For example, which page"></textarea>
        <button class="btn btn-ghost">Send report</button>
      </form>
    </section>`}`;

  const result   = box.querySelector('.ai-result');
  const comments = box.querySelector('.comments');
  const more     = box.querySelector('[data-do="more"]');
  let page = 1;

  // ── AI ──────────────────────────────────────────────────────
  async function runAi(kind, body) {
    if (!loggedIn()) return;
    const buttons = box.querySelectorAll('[data-do="summary"], [data-do="quiz"], [data-do="fresh"]');
    buttons.forEach(b => { b.disabled = true; });
    result.hidden = false;
    thinking(result);
    try {
      const data = await api(`/notes/${note.id}/${kind}`, { method: 'POST', body, timeout: AI_TIMEOUT });
      if (kind === 'summary') {
        result.innerHTML = '<p class="ai-text"></p><p class="ask-hint">Made by AI from this note. It can be wrong, so check it against the note.</p>';
        result.querySelector('.ai-text').textContent = data.summary;
      } else showQuiz(data.quiz);
      if (data.left <= 5) showToast(`${data.left} AI use${data.left === 1 ? '' : 's'} left today`, '#fbbf24');
    } catch(err) {
      result.hidden = true;
      error(err);
    }
    buttons.forEach(b => { b.disabled = false; });
  }

  function showQuiz(questions) {
    let answered = 0, right = 0;
    result.innerHTML = `<ol class="quiz">${questions.map((q, i) => `
      <li><p>${esc(q.question)}</p>
        ${q.options.map((option, n) => `<button class="quiz-option" data-q="${i}" data-n="${n}">${esc(option)}</button>`).join('')}
        <p class="quiz-why" hidden></p></li>`).join('')}</ol>
      <p class="quiz-score" hidden></p>
      <button class="link-btn" data-do="fresh">Make new questions</button>
      <p class="ask-hint">Made by AI from this note, so an answer can be wrong. New questions use up one of your daily AI questions.</p>`;
    result.querySelector('.quiz').addEventListener('click', e => {
      const chosen = e.target.closest('.quiz-option');
      if (!chosen) return;
      const q    = questions[Number(chosen.dataset.q)];
      const good = Number(chosen.dataset.n) === q.answer;
      const item = chosen.closest('li');
      item.querySelectorAll('.quiz-option').forEach((b, n) => {
        b.disabled = true;
        if (n === q.answer) { b.classList.add('right'); b.append(' (correct)'); }
        else if (b === chosen) { b.classList.add('wrong'); b.append(' (your answer)'); }
      });
      const why = item.querySelector('.quiz-why');
      why.textContent = `${good ? 'Correct.' : 'Not quite.'} ${q.explanation}`;
      why.hidden = false;
      answered++;
      if (good) right++;
      if (answered === questions.length) {
        const score = result.querySelector('.quiz-score');
        score.textContent = `You got ${right} out of ${questions.length} right.`;
        score.hidden = false;
      }
    });
  }

  // ── COMMENTS ────────────────────────────────────────────────
  async function loadComments(next = 1) {
    try {
      const data = await api(`/notes/${note.id}/comments?page=${next}`);
      page = next;
      const html = data.comments.map(c => `
        <div class="comment" data-id="${c.id}">
          <p class="comment-by"><b>${esc(c.author)}</b>${c.byUploader ? ' (uploader)' : ''}, ${date(c.createdAt)}
            ${c.mine || window.isSiteOwner() ? '<button class="link-btn danger" data-do="delete-comment">Delete</button>' : ''}</p>
          <p class="comment-text">${esc(c.text)}</p>
        </div>`).join('');
      if (next === 1) comments.innerHTML = html || '<p class="ask-hint">No comments yet.</p>';
      else comments.insertAdjacentHTML('beforeend', html);
      more.hidden = !data.hasMore;
    } catch(err) { error(err); }
  }

  box.querySelector('.comment-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (!loggedIn()) return;
    const input  = e.target.querySelector('textarea');
    const button = e.target.querySelector('button');
    button.disabled = true;
    try {
      await api(`/notes/${note.id}/comments`, { method: 'POST', body: { text: input.value } });
      input.value = '';
      await loadComments();
      onComment();
    } catch(err) { error(err); }
    button.disabled = false;
  });

  async function deleteComment(button) {
    if (!confirm('Delete this comment?')) return;
    try {
      await api(`/comments/${button.closest('.comment').dataset.id}`, { method: 'DELETE' });
      await loadComments();
      onComment();
    } catch(err) { error(err); }
  }

  // ── REPORT ──────────────────────────────────────────────────
  const reportForm = box.querySelector('.report-form');
  reportForm?.addEventListener('submit', async e => {
    e.preventDefault();
    const button = reportForm.querySelector('button');
    button.disabled = true;
    try {
      const reason = reportForm.elements.reason.value;
      await api(`/notes/${note.id}/report`, { method: 'PUT', body: { reason, details: reportForm.querySelector('textarea').value } });
      reportForm.closest('section').innerHTML = '<p>Thank you. The site owner will look at this note.</p>';
    } catch(err) { error(err); }
    button.disabled = false;
  });

  box.onclick = e => {
    const button = e.target.closest('[data-do]');
    if (!button) return;
    const actions = {
      ask:     onAsk,
      summary: () => runAi('summary'),
      quiz:    () => runAi('quiz'),
      fresh:   () => runAi('quiz', { fresh: true }),
      more:    () => loadComments(page + 1),
      report:  () => { if (loggedIn()) reportForm.hidden = !reportForm.hidden; },
      'delete-comment': () => deleteComment(button),
    };
    actions[button.dataset.do]();
  };

  loadComments();
}
