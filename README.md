# RutinasGym — PuertoFit

Responsive web app for member sign-in, today's workout, instructor search by identity document, difficulty-level selection and dynamic exercise assignment.

## Frontend deployment on Hostinger

This repository includes a static production build in its root for Hostinger Git Deployment to `public_html`. Connect branch `main` and deploy the repository root. The backend is separate and must be configured before real user login works.

`public/config.js` is copied into the deployed root and controls the API endpoint. Its default is `/api` (same-origin reverse proxy). After deploying the API, point it to the HTTPS API origin, for example `https://api.example.com/api`, if Hostinger cannot proxy `/api` to the Node service. Set matching CORS origins and cookie settings in the API environment.

When changing frontend sources, run `npm install && npm run build`, then commit and push both source and generated root files. The build script refreshes the Hostinger-ready static files.

## API + Oracle setup

See [api/README.md](api/README.md). The server-side API uses Oracle Autonomous Database/Oracle Database, bcrypt password hashes, HttpOnly session cookies, login rate limiting and admin-only routes. Do not expose database credentials or wallets in the browser or GitHub.

To prepare the Oracle exercise catalog, the workbook's `Ejercicios` tab was imported to `api/data/seed-exercises.json` (120 records with original codes). The sheet contains one legacy series/repetitions value per exercise, not separate values per difficulty; the importer initially applies that value to all three levels. New exercises have editable Básico/Avanzado/Experto values.

## Preview

The sign-in page includes clearly labeled user/instructor previews using fictitious local data. These previews do not authenticate or connect to Oracle. Real accounts must be created through the protected admin API after the database is configured.
