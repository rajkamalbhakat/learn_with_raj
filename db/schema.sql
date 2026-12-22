-- Learn with Raj database (Postgres).
-- Every statement is safe to run again, so `npm run db:setup` can run on each deploy.

create table if not exists users (
  id         text primary key,              -- Firebase user id
  name       text not null,
  created_at timestamptz not null default now()
);

-- Set while the site owner has blocked this person.
alter table users add column if not exists blocked_at timestamptz;

-- A file someone has started uploading but not published yet.
create table if not exists uploads (
  id         uuid primary key default gen_random_uuid(),
  user_id    text not null references users(id) on delete cascade,
  path       text not null unique,
  file_name  text not null,
  mime       text not null,
  size       integer not null,
  created_at timestamptz not null default now()
);
create index if not exists uploads_user_idx on uploads (user_id, created_at);

create table if not exists notes (
  id          uuid primary key default gen_random_uuid(),
  author_id   text not null references users(id) on delete cascade,
  title       text not null,
  subject     text not null,
  topic       text not null,
  university  text not null default '',
  semester    text not null default '',
  description text not null default '',
  tags        text[] not null default '{}',
  file_path   text not null unique,
  file_name   text not null,
  mime        text not null,
  size        integer not null,
  downloads   integer not null default 0,
  created_at  timestamptz not null default now()
);
-- The 11-character id of a YouTube video that explains the note, or empty.
alter table notes add column if not exists video_id text not null default '';
-- Set while the site owner keeps the note at the top of the site.
alter table notes add column if not exists pinned_at timestamptz;
create index if not exists notes_created_idx on notes (created_at desc);
drop index if exists notes_subject_idx;
create index if not exists notes_subject_lower_idx on notes (lower(subject));
create index if not exists notes_author_idx on notes (author_id);

-- One rating per person per note. Rating again replaces the old one.
create table if not exists ratings (
  note_id    uuid not null references notes(id) on delete cascade,
  user_id    text not null references users(id) on delete cascade,
  stars      smallint not null check (stars between 1 and 5),
  updated_at timestamptz not null default now(),
  primary key (note_id, user_id)
);

-- Notes people keep for later.
create table if not exists saves (
  user_id    text not null references users(id) on delete cascade,
  note_id    uuid not null references notes(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, note_id)
);
create index if not exists saves_note_idx on saves (note_id);

-- Counts questions to the AI helper, to keep the Gemini bill under control.
create table if not exists ai_usage (
  day     date not null default current_date,
  user_id text not null references users(id) on delete cascade,
  count   integer not null default 0,
  primary key (day, user_id)
);

-- 'paper' is a previous year question paper. Everything else about it works like a note.
alter table notes add column if not exists kind text not null default 'note';
alter table notes add column if not exists exam_year smallint;
create index if not exists notes_papers_idx on notes (exam_year desc) where kind = 'paper';

-- Summaries and quizzes the AI already made. A note's file never changes, so they are made once and shared.
create table if not exists note_ai (
  note_id    uuid not null references notes(id) on delete cascade,
  kind       text not null check (kind in ('summary', 'quiz')),
  content    jsonb not null,
  created_at timestamptz not null default now(),
  primary key (note_id, kind)
);

create table if not exists comments (
  id         uuid primary key default gen_random_uuid(),
  note_id    uuid not null references notes(id) on delete cascade,
  user_id    text not null references users(id) on delete cascade,
  body       text not null,
  created_at timestamptz not null default now()
);
create index if not exists comments_note_idx on comments (note_id, created_at desc);
create index if not exists comments_user_idx on comments (user_id, created_at);

-- Notes students are looking for. note_id is the note that answered it. If that note goes, the request opens again.
create table if not exists requests (
  id         uuid primary key default gen_random_uuid(),
  user_id    text not null references users(id) on delete cascade,
  title      text not null,
  subject    text not null default '',
  details    text not null default '',
  note_id    uuid references notes(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists requests_created_idx on requests (created_at desc);
create index if not exists requests_user_idx on requests (user_id, created_at);
create index if not exists requests_note_idx on requests (note_id);

-- One report per person per note. The owner sees them on the admin page.
create table if not exists reports (
  note_id    uuid not null references notes(id) on delete cascade,
  user_id    text not null references users(id) on delete cascade,
  reason     text not null,
  details    text not null default '',
  created_at timestamptz not null default now(),
  primary key (note_id, user_id)
);
create index if not exists reports_user_idx on reports (user_id, created_at);
alter table requests add column if not exists university text not null default '';
