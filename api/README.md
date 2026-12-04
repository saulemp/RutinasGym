# RutinasGym API + SQLite

The browser never connects directly to the database. This API owns authentication, authorization and database access. The SQLite file is stored on the server outside the public web root, following the same deployment pattern as Tarjetas and Escondidas.

## Setup on the server

1. Use Node.js 24 or newer (`node:sqlite` is built in).
2. Set `DB_PATH` to a private persistent path; default: `/mnt/videos/RutinasGymData/rutinas-gym.sqlite`.
3. Set `SESSION_SECRET` to a random value of at least 32 characters. Keep it in the service manager's protected environment, not GitHub.
4. Set `FRONTEND_ORIGINS` to the exact HTTPS Hostinger site origin. If API and website are on separate domains, set `COOKIE_SAME_SITE=none` and use HTTPS for both.
5. Run `npm ci`, then `npm run import-exercises` and `npm run create-admin` with the admin fields provided through the protected environment.
6. Run `npm start`; the service listens on loopback by default. Check `/api/health`.

The API initializes the schema idempotently. Passwords are stored only as bcrypt hashes. The SQLite database, service environment and backups must remain outside the static website directory.

New member accounts receive six standard routines automatically: Monday/Wednesday/Friday for arms, back and chest; Tuesday/Thursday/Saturday for legs. Each day receives one exercise from each available muscle category, using the member's level for its sets and repetitions. Sunday is left as rest. The workbook currently has no chest category or chest exercises, so the standard routine includes the chest slot in its name but no chest movement until the instructor adds one under the new “Pecho” category. The instructor can then edit each member's routines as usual.

## Endpoints

- `POST /api/auth/login` — username or identity document + password; rate-limited; session is an HttpOnly cookie plus a short-lived token for the separate Hostinger origin.
- `POST /api/auth/logout`, `GET /api/auth/me`
- `GET /api/routines/today`, `GET /api/exercises` — signed-in member.
- `GET/POST /api/member/weight` — a member's private weight log. Entries are scoped to the authenticated account; one measurement is stored per date, and posting again for that date updates it.
- `GET /api/admin/users/search?document=...`, `GET/PUT /api/admin/users/:id/routines`, `POST /api/admin/users`, `POST /api/admin/exercises` — admin only.

Spreadsheet exercises are marked as predefined: instructors can edit only their sets/repetitions in the app. Spreadsheet imports continue refreshing catalog metadata (name, image URL, description, and muscle group), but preserve sets/repetitions for existing codes; new spreadsheet codes receive the sheet's initial values. Exercises created in the app receive the next available numeric code starting at 1000.

Member accounts store an optional `expires_on` date (ISO `YYYY-MM-DD`). New accounts require a future expiration date; instructors can view/update it on the member profile. Expired members are rejected at login with an expiration notice. The administrator can list active member accounts alphabetically with `GET /api/admin/users` and load a member profile with `GET /api/admin/users/:id`.
