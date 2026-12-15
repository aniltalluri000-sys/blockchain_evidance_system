# Blockchain Evidence System

A web app for recording digital evidence, fingerprinting files with SHA-256, and storing each record in a hash-linked blockchain. It runs on Netlify: static pages in `public/`, an API in a Netlify Function (`netlify/functions/api.mts`), and data in Netlify Database (Postgres).

## Features

- Register evidence with a case ID, investigator, and description
- SHA-256 hashes are computed in the browser, so evidence files never leave the user's device
- Every record appends a block that links to the previous block's hash
- Verify a file against its recorded hash (authentic / tampered / not found)
- Search records by case ID
- View the chain with a live integrity check, and download it as `blockchain.json`

## Pages

| Path | Purpose |
| --- | --- |
| `/` | Register evidence and view totals |
| `/verify` | Verify a file against its stored hash |
| `/blockchain` | View and validate the chain |
| `/evidence` | All evidence records |
| `/search` | Search by case ID |
| `/download` | Download the chain as JSON |

## API

`GET /api/stats`, `GET /api/evidence[?case_id=]`, `POST /api/evidence`, `POST /api/verify`, `GET /api/blockchain`, `GET /api/blockchain/validate`, `GET /api/blockchain/download`.

## Development

```bash
npm install
netlify dev
```

The database schema lives in `db/schema.ts`. After changing it, run `npx drizzle-kit generate --name <change>`. Netlify applies migrations from `netlify/database/migrations/` on deploy. `blockchain.json` is the chain from the original Python version; it is imported into the database by a migration, and block hashes use the same format, so the old blocks still validate.

## Note

This is an educational project. Before using it for real investigations, add authentication, authorization, audit logging, and access controls.
