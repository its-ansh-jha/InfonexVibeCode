# Repository Guidelines

## Project Structure & Module Organization

This is a TypeScript full-stack app with a Vite React client and Express server.

- `client/src/` contains React pages, components, hooks, contexts, and browser utilities.
- `server/` contains API routes, middleware, SEO pages, MCP support, templates, and server-side integrations.
- `server/lib/` holds reusable server services such as AI providers, sandbox access, project intelligence, and tool implementations.
- `shared/` contains shared models and Drizzle/Zod schema definitions used by both client and server.
- `config/` contains Vite, Tailwind, and Drizzle configuration. PostCSS plugins are configured in `config/vite.config.ts`.
- `scripts/` contains maintenance and provisioning utilities; `infra/` contains the sandbox image definition.
- Build output is generated in `dist/` and should not be edited by hand.

## Build, Test, and Development Commands

- `npm run dev` starts the development server with `.env` loaded via `tsx`.
- `npm run build` builds the Vite client and bundles the Express server into `dist/`.
- `npm start` runs the production build from `dist/index.js`.
- `npm run check` runs TypeScript type checking with `tsc`.
- `npm run db:push` pushes Drizzle schema changes to the configured database.

Run `npm install` after dependency changes and commit both `package.json` and `package-lock.json`.

## Coding Style & Naming Conventions

Use TypeScript, ES modules, React functional components, and hooks. Prefer explicit types for exported functions and shared data shapes. Use two-space indentation in JSON and follow the surrounding TypeScript formatting style.

React components and page files use `PascalCase` (`PreviewPage.tsx`, `SecretsRequestCard.tsx`). Hooks use `useX` naming. Server utility modules use descriptive camelCase filenames where already established, such as `projectIntelligence.ts`.

## Testing Guidelines

There is no dedicated test runner configured. Treat `npm run check` as the required baseline before handing off changes. For UI changes, run the app locally with `npm run dev` and manually verify affected pages. For server or schema changes, include focused manual API/database verification notes in the PR.

## Commit & Pull Request Guidelines

Recent commits use short imperative summaries, for example `Improve agent tools and chat UI`. Keep commit subjects concise and specific. Use prefixes only when meaningful, such as `checkpoint:` for baseline snapshots.

Pull requests should include a clear description, changed areas, verification steps, and screenshots for visible UI changes. Link related issues when available and call out required environment variables or migrations.

## Security & Configuration Tips

Keep secrets in `.env`; never commit API keys. Important server integrations depend on environment variables such as AI provider keys, Firebase credentials, database configuration, and `TINYFISH_API_KEY`. Avoid logging secrets, request tokens, or full uploaded file contents.
