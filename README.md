# Learn with Raj

Students upload, find, rate and download study notes. Live at https://learn-with-raj.vercel.app

| Part | Where |
| --- | --- |
| Website | `public/` |
| API (Express, runs on Vercel) | `api/`, `server/` |
| Database (Supabase Postgres) | `db/schema.sql` |
| Uploaded files | Private `note-files` bucket in Supabase Storage |
| Login | Firebase Authentication |

## Run it on your computer

You need [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm run dev
```

Open http://localhost:3000. You do not need any keys: this uses a small local database and keeps files in `.data/`. Logging in uses the real Firebase project.

Run the tests with `npm test`.

## Connect the live site (once)

1. In Supabase, open your project and collect:
   - **Connect > Transaction pooler**: the connection string. Replace `[YOUR-PASSWORD]` with your database password.
   - **Project Settings > API Keys**: the secret key.
   - The project URL, `https://<project>.supabase.co`.
2. In Vercel, open the project's **Settings > Environment Variables** and add:

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | the connection string |
   | `SUPABASE_URL` | the project URL |
   | `SUPABASE_SECRET_KEY` | the secret key |

3. Redeploy. The deploy creates the tables and the file bucket by itself.
4. Open `/api/health` on the site. It shows `{"ok":true}` when everything is connected.

Never put the connection string or the secret key in `public/`, in a commit or in a chat.

## API

Routes marked 🔒 need the header `Authorization: Bearer <Firebase ID token>`.

| Route | What it does |
| --- | --- |
| `GET /api/health` | Checks the database connection |
| `GET /api/notes?q=&subject=&sort=&page=` | Searches notes. `sort` is `newest`, `downloads` or `rating` |
| `GET /api/stats` | Totals for the home page |
| `GET /api/leaderboard` | Top uploaders and most downloaded notes |
| `POST /api/uploads` 🔒 | Checks the file and returns an upload link |
| `POST /api/notes` 🔒 | Publishes an uploaded file as a note |
| `DELETE /api/notes/:id` 🔒 | Deletes your own note and its file |
| `PUT /api/notes/:id/rating` 🔒 | Rates a note from 1 to 5, once per person |
| `POST /api/notes/:id/download` | Counts the download and returns a link that works for 5 minutes |
