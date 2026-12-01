# RutinasGym API + Oracle

The browser never connects directly to Oracle. This API owns authentication, authorization and database access.

## Oracle setup

1. Create an Oracle Autonomous Database (or an Oracle DB reachable from the API host). Oracle account/ADB provisioning and wallet download must happen in the account owner's OCI tenancy; this repository does not contain OCI credentials.
2. Create a dedicated application schema/user with a strong password and sufficient quota. Do not use Oracle `ADMIN` at runtime.
3. Connect as the application schema owner and run `sql/schema.sql` once.
4. Configure environment variables using `.env.example` as a checklist. Store secrets and wallet files in the API host's protected configuration, not in GitHub or the web root.
5. In this folder run `npm ci && npm start`. The API listens on `PORT`; check `/api/health`.
6. If upgrading an existing database, run `sql/migrate-username.sql` once. From a trusted terminal, provision the first administrator with `ADMIN_USERNAME`, `ADMIN_DOCUMENT`, `ADMIN_NAME`, `ADMIN_PASSWORD` and `npm run create-admin`. Inject these values through the API host's protected environment; do not put the password in browser JavaScript or Git history.
7. Import the exercise library with `npm run import-exercises`. It preserves the numeric codes from the workbook. The legacy sheet has one series/repetitions string per exercise, so initial import uses that value for each level.

Oracle Autonomous Database thin-driver connections can use a walletless secure connect descriptor. If using a wallet, mount it outside the web root and set `ORACLE_WALLET_DIR` and wallet password as secret environment variables.

## Deploy and connect

The current Hostinger Git website is static. Deploy this API on a server-side Node.js runtime that has outbound network access to Oracle (Hostinger Node.js app hosting, if available in the plan, or a secured Oracle Cloud/other server). Set `FRONTEND_ORIGINS` to the exact HTTPS website origin. If the API is on a separate site, set `COOKIE_SAME_SITE=none`; secure cookies require HTTPS. Keep CORS restricted to the exact frontend origin, never `*` with credentialed cookies.

Set the deployed frontend's `config.js` value `window.RUTINAS_GYM_API_BASE` to the API's HTTPS base URL ending in `/api`, or configure a same-origin `/api` reverse proxy. Keep the API's `.env` and Oracle wallet outside the public web root.

## Endpoints

- `POST /api/auth/login` — username or identity document + password; rate-limited; session is an HttpOnly cookie.
- `POST /api/auth/logout`, `GET /api/auth/me`
- `GET /api/routines/today`, `GET /api/exercises` — signed-in member.
- `GET /api/admin/users/search?document=...`, `GET/PUT /api/admin/users/:id/routines`, `POST /api/admin/users`, `POST /api/admin/exercises` — admin only.
