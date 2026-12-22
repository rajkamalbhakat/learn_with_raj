import { FILE_TYPES, MAX_FILE_SIZE } from './files.js';
import { HttpError } from './errors.js';

export const SUBJECTS = ['DSA', 'C Programming', 'Physics', 'DBMS', 'Maths', 'OS'];
// A part in brackets is a short name that means the same university.
export const UNIVERSITIES = ['AKTU', 'Anna University', 'Delhi University (DU)', 'GTU', 'JNTU', 'MAKAUT', 'Mumbai University (MU)', 'Pune University (SPPU)', 'VTU'];
export const REPORT_REASONS = ['wrong', 'copied', 'unreadable', 'other'];
export const SEMESTERS = ['Semester 1', 'Semester 2', 'Semester 3', 'Semester 4'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function text(value, label, max, required = false) {
  if (value !== undefined && value !== null && typeof value !== 'string') throw new HttpError(400, `${label} must be text.`);
  const clean = (value ?? '').replaceAll('\0', '').trim();
  if (required && !clean) throw new HttpError(400, `${label} is required.`);
  if (clean.length > max) throw new HttpError(400, `${label} can be at most ${max} characters.`);
  return clean;
}

// The name of a subject or university, which students can add themselves.
function name(value, label, max, required = false) {
  const clean = text(value, label, max, required).normalize('NFC').replace(/\s+/g, ' ');
  if (clean && !/\p{L}/u.test(clean)) throw new HttpError(400, `${label} needs a name with letters.`);
  return clean;
}

const YOUTUBE_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'];

// Only the video id is kept, so a note can never point anywhere but YouTube.
function youtubeId(value) {
  const link = text(value, 'YouTube link', 300);
  if (!link) return '';
  const wrong = new HttpError(400, 'That is not a YouTube video link. Copy it from the Share button on YouTube.');
  let url;
  try { url = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`); } catch { throw wrong; }
  if (!YOUTUBE_HOSTS.includes(url.hostname)) throw wrong;
  const [first, second] = url.pathname.split('/').filter(Boolean);
  const id = url.hostname === 'youtu.be' ? first
    : ['shorts', 'live', 'embed'].includes(first) ? second
    : url.searchParams.get('v');
  if (!/^[\w-]{11}$/.test(id ?? '')) throw wrong;
  return id;
}

export function uuid(value, message = 'Note not found.') {
  if (typeof value !== 'string' || !UUID.test(value)) throw new HttpError(404, message);
  return value;
}

export function uploadInput(body = {}) {
  const fileName = text(body.fileName, 'File name', 200, true);
  const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
  if (!Object.hasOwn(FILE_TYPES, ext)) throw new HttpError(400, 'Only PDF, PNG, JPG and TXT files are allowed.');
  if (!Number.isInteger(body.size) || body.size < 1) throw new HttpError(400, 'The file is empty.');
  if (body.size > MAX_FILE_SIZE) throw new HttpError(400, 'The file can be at most 20 MB.');
  return { fileName, ext, mime: FILE_TYPES[ext], size: body.size };
}

export function noteInput(body = {}) {
  const subject = name(body.subject, 'Subject', 40, true);
  const semester = text(body.semester, 'Semester', 50);
  if (semester && !SEMESTERS.includes(semester)) throw new HttpError(400, 'Please choose a semester from the list.');
  const rawTags = body.tags ?? [];
  if (!Array.isArray(rawTags)) throw new HttpError(400, 'Tags must be a list.');
  const tags = [...new Set(rawTags.map(t => text(t, 'Each tag', 30)).filter(Boolean))];
  if (tags.length > 10) throw new HttpError(400, 'You can add at most 10 tags.');
  const kind = body.kind ?? 'note';
  if (kind !== 'note' && kind !== 'paper') throw new HttpError(400, 'Choose notes or a previous year paper.');
  const paper = kind === 'paper';
  const examYear = paper ? body.examYear : null;
  if (paper && (!Number.isInteger(examYear) || examYear < 1980 || examYear > new Date().getFullYear() + 1)) {
    throw new HttpError(400, 'Please enter the year of the exam, such as 2024.');
  }
  return {
    kind, examYear,
    requestId: body.requestId ? uuid(body.requestId, 'Request not found.') : null,
    uploadId: uuid(body.uploadId, 'Upload not found. Please choose the file again.'),
    title: text(body.title, 'Title', 150, !paper) || `${subject} question paper ${examYear}`,
    topic: text(body.topic, 'Topic', 100, !paper),
    university: name(body.university, 'University', 100, paper),
    description: text(body.description, 'Description', 2000),
    videoId: youtubeId(body.videoLink),
    subject, semester, tags,
  };
}

export function askInput(body = {}) {
  const history = body.history ?? [];
  if (!Array.isArray(history)) throw new HttpError(400, 'History must be a list.');
  return {
    question: text(body.question, 'Your question', 2000, true),
    noteId: body.noteId ? uuid(body.noteId) : null,
    history: history.slice(-6).map(turn => {
      if (turn?.role !== 'student' && turn?.role !== 'helper') throw new HttpError(400, 'History is not valid.');
      return { role: turn.role, text: text(turn.text, 'Each message', 20000, true) };
    }),
  };
}

export function commentInput(body = {}) {
  return text(body.text, 'Your comment', 1000, true);
}

export function requestInput(body = {}) {
  return {
    title: text(body.title, 'The topic', 150, true),
    subject: name(body.subject, 'Subject', 40),
    university: name(body.university, 'University', 100),
    details: text(body.details, 'Details', 500),
  };
}

export function reportInput(body = {}) {
  if (!REPORT_REASONS.includes(body.reason)) throw new HttpError(400, 'Please choose what is wrong with the note.');
  return { reason: body.reason, details: text(body.details, 'Details', 500, body.reason === 'other') };
}

export function starsInput(body = {}) {
  if (!Number.isInteger(body.stars) || body.stars < 1 || body.stars > 5) {
    throw new HttpError(400, 'Choose a whole number from 1 to 5.');
  }
  return body.stars;
}

export function listInput(query) {
  const one = v => (typeof v === 'string' ? v.replaceAll('\0', '').trim() : '');
  const page = Number(one(query.page) || 1);
  return {
    q: one(query.q).slice(0, 100),
    subject: one(query.subject),
    sort: one(query.sort),
    view: one(query.view),
    author: one(query.author),
    kind: ['paper', 'all'].includes(one(query.kind)) ? one(query.kind) : 'note',
    university: one(query.university),
    page: Number.isInteger(page) && page >= 1 && page <= 10000 ? page : 1,
  };
}
