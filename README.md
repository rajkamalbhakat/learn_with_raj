# Learn with Raj

Students upload, find, rate, save and download study notes, and ask an AI helper their doubts. The AI can read a note, summarise it and make a quiz from it. Students can also comment on notes, request notes, share previous year papers and report bad notes. Live at https://learn-with-raj.vercel.app

| Part | Where |
| --- | --- |
| Website | `public/` |
| API (Express, runs on Vercel) | `api/`, `server/` |
| Database (Neon Postgres) | `db/schema.sql` |
| Uploaded files | Private Vercel Blob store |
| AI helper (Google Gemini) | `server/ai.js` |
| Login | Firebase Authentication |

## Run it on your computer

You need [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm run dev
```

Open http://localhost:3000. You do not need any keys: this uses a small local database and keeps files in `.data/`. Logging in uses the real Firebase project.

If the site's address ever changes, update `LIVE_HOST` in `public/shared.js`. Then add the address in Firebase (Authentication, Settings, Authorized domains), and add `https://<address>/__/auth/handler` to the web client's authorized redirect URIs in Google Cloud. Google login stops working without both.

To try the AI helper too, copy `.env.example` to `.env` and add a Gemini key.

Run the tests with `npm test`.

## How the live site is connected

Everything is in the `learn-with-raj` project on Vercel. Each deploy creates any missing tables by itself.

- **Storage** tab: the `learn-with-raj-db` database (Neon) and the `learn-with-raj-blob` file store. Vercel fills in their keys. Preview deploys get their own copy of the database, but share the file store.
- **Environment Variables**: `GEMINI_API_KEY` turns on the AI helper. Without it, the rest of the site still works. `GEMINI_MODEL` is optional: a comma-separated list of models to try in order. It defaults to `gemini-3.5-flash-lite,gemini-3.8-flash`, the faster one first.

- **Environment Variables**: `ADMIN_EMAIL` is the login that owns the site. See below.

Open `/api/health` on the site to check the database. It shows `{"ok":true}` when it is connected.

Never put a key in `public/`, in a commit or in a chat.

## Admin page

The owner of the site can open `/admin` to check reported notes, pin or delete any note, block users and see the numbers.

Set `ADMIN_EMAIL` in Vercel to the email the owner logs in with, then redeploy. The email must be verified in Firebase: Google logins always are, but an email and password login only counts once its address is verified. Without `ADMIN_EMAIL`, nobody is the owner. Keep the address out of the code, because the server checks it and the page never needs it.

Someone is counted as a user from their first visit to the site while logged in.

## Phone app

The site can be installed on Android and iPhone from the browser, with no app store. `public/manifest.webmanifest` holds the name and icons, and `public/app.js` shows the "Get the app" hint and tells people with the app when a new version is ready.

`public/sw.js` only shows `offline.html` when there is no internet. It keeps no copy of the site, so a deploy reaches everyone. If you change `offline.html`, change the number in `CACHE` too. Never let it handle `/api/` or `/__/`, because login goes through `/__/`.

## Limits

- 20 MB per file and 30 uploads per person per day.
- 40 photos per note. They are made smaller in the browser and joined into one PDF, about 0.3 to 0.5 MB a page.
- 50 comments, 20 reports and 5 note requests per person per day.
- 20 AI questions per person per day, and 300 for the whole site. The owner gets 100, which also count towards the 300. A summary or quiz counts as one question for the student who makes it first. After that it is saved in the database and free for everyone, until someone asks for new quiz questions. Change these at the top of `server/app.js`.
- The free plans hold about 1 GB of files and 1 GB of data.

## API

Routes marked 🔒 need the header `Authorization: Bearer <Firebase ID token>`. Routes marked 👑 need the owner's token.

| Route | What it does |
| --- | --- |
| `GET /api/health` | Checks the database connection |
| `GET /api/me` 🔒 | Whether you are the owner or blocked, and your daily AI questions |
| `GET /api/notes?q=&subject=&sort=&view=&author=&kind=&university=&page=` | Searches notes. `kind` is `note` (the default), `paper` for previous year papers, or `all`. Pinned notes come first when `sort` is `newest`. `sort` is `newest`, `downloads`, `rating` or `year`. `view` is `saved` or `mine` 🔒 |
| `GET /api/notes/:id` | One note with its details |
| `GET /api/subjects` | The usual subjects and the ones students added in notes and requests |
| `GET /api/universities` | The usual universities and the ones students added in notes and requests |
| `GET /api/stats` | Totals for the home page |
| `GET /api/leaderboard` | Top uploaders and most downloaded notes |
| `POST /api/uploads` 🔒 | Checks the file and returns an upload link |
| `POST /api/notes` 🔒 | Publishes an uploaded file as a note. A new `subject` is added for everyone. `videoLink` is an optional YouTube link. A paper has `kind: "paper"`, `university` and `examYear`. `requestId` marks a request as answered |
| `DELETE /api/notes/:id` 🔒 | Deletes your own note and its file. The owner can delete any note |
| `PUT /api/notes/:id/rating` 🔒 | Rates a note from 1 to 5, once per person |
| `PUT` or `DELETE /api/notes/:id/save` 🔒 | Saves a note for later, or removes it |
| `POST /api/ask` 🔒 | Asks the AI helper a question. With `noteId`, it reads that note's file |
| `POST /api/notes/:id/summary` 🔒 | A short AI summary of the note |
| `POST /api/notes/:id/quiz` 🔒 | An AI quiz from the note. `{"fresh": true}` makes new questions |
| `GET` or `POST /api/notes/:id/comments` | Reads comments, or writes one 🔒 |
| `DELETE /api/comments/:id` 🔒 | Deletes your own comment. The owner can delete any |
| `PUT /api/notes/:id/report` 🔒 | Reports a note to the owner |
| `GET` or `POST /api/requests` | Lists requested notes, or asks for one 🔒 |
| `DELETE /api/requests/:id` 🔒 | Deletes your own request. The owner can delete any |
| `POST /api/notes/:id/download` | Counts the download and returns a link that works for 5 minutes |
| `GET /api/admin/stats` 👑 | Users, notes, downloads and AI questions |
| `GET /api/admin/reports` 👑 | Reported notes with the reasons |
| `DELETE /api/admin/notes/:id/reports` 👑 | Keeps a reported note and clears its reports |
| `GET /api/admin/users?q=&page=` 👑 | Searches users by name |
| `PUT` or `DELETE /api/admin/users/:id/block` 👑 | Blocks or unblocks a user |
| `PUT` or `DELETE /api/admin/notes/:id/pin` 👑 | Pins a note to the top, or unpins it |
