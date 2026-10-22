# InfonexVibeCode

The TypeScript application serving [infonex.tech](https://infonex.tech): a React client, an Express API, and shared database schemas.

## Project layout

```text
client/       React pages, components, browser code, and public assets
server/       API, authentication, AI services, sandbox tools, and templates
shared/       Types, database schema, and domain helpers shared by the app
config/       Vite, Tailwind, and Drizzle settings
scripts/      Maintenance and provisioning utilities
infra/        E2B sandbox image definition
docs/         Integration and deployment notes
```

`dist/` and `node_modules/` are generated locally and excluded from Git.

## Development

Use Node.js 20.19+ or 22+ and run commands from the repository root.

```sh
npm ci
touch .env
# Fill in the database, Clerk, and integration settings you need.
npm run dev
```

The app uses port 5000 unless `PORT` is set. Configure `DATABASE_URL`, `CLERK_SECRET_KEY`, and `VITE_CLERK_PUBLISHABLE_KEY` in your local `.env` for authenticated application features. Provider and sandbox credentials enable their respective integrations. All `VITE_*` settings are public and are included in the browser build; keep server secrets in variables without that prefix.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the API and Vite development server with `.env` loaded |
| `npm run check` | Check TypeScript types |
| `npm run build` | Build the client and server into `dist/` |
| `npm start` | Run the production bundle; provide environment variables through the process manager |
| `npm run db:push` | Apply the shared schema to the configured database; review schema changes before running |

Vite reads the root `.env` when building the client. Production must also provide the server environment, such as through systemd's `EnvironmentFile`.

## Production

See [docs/deployment.md](docs/deployment.md) for the server layout, verification, and rollback steps. Environment files, production credentials, and SSH keys belong outside Git.
