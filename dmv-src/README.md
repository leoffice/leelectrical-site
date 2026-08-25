# DMV Command Center (Board)

Private soft-launch app for people + licenses + vehicles (NY/NJ).

## Soft launch (local)

```bash
npm install
npx wrangler d1 migrations apply dmv-db --local
npm test
npx wrangler pages dev public --local --port 8788
```

Open http://localhost:8788 — sign in as `admin@admin.com` (no password).

## Data sources

See `docs/DATA_SOURCES.md`.
