# InfonexAgent custom E2B template

Sandbox template with pre-installed `node_modules` for the `react-vite` and
`expo` boilerplates. `createBoilerplateProject` copies
`/home/user/templates/<stack>/node_modules` into the project directory, so the
per-project `npm install` becomes a fast delta instead of a 60-180s cold
install (which also OOM-killed Metro on 2GB sandboxes).

## Files

- `extract-manifests.ts` — regenerates `react-vite/package.json`,
  `expo/package.json`, and `VERSION` from the live boilerplate definitions in
  `server/lib/boilerplate.ts`. Never edit the generated manifests by hand.
- `Dockerfile` — extends `e2bdev/code-interpreter:latest`, npm-installs both
  manifests under `/home/user/templates/`.
- `e2b.toml` — template name `infonex-appbuilder`; the CLI appends
  `template_id` after the first build.

## Building (on prod — needs Docker)

```bash
# 0. One-time: install prerequisites
sudo apt-get install -y docker.io
npm install -g @e2b/cli

# 1. Regenerate manifests from the current boilerplate (repo root)
npx tsx --env-file=.env infra/e2b-template/extract-manifests.ts

# 2. Authenticate (E2B_ACCESS_TOKEN, or `e2b auth login`)
export E2B_ACCESS_TOKEN=...   # from e2b.dev dashboard

# 3. Build & publish
cd infra/e2b-template
e2b template build

# 4. Record the template id (printed by the CLI / appended to e2b.toml)
#    and set it in /opt/infonexagent/shared/.env:
#      E2B_TEMPLATE_ID=<template_id>
#    then: sudo systemctl restart infonexagent
```

If `E2B_TEMPLATE_ID` is unset, the server falls back to the default
code-interpreter template and `createBoilerplateProject`'s `cp -a` is a
graceful no-op — everything still works, just slower.

## Rebuild triggers

Rebuild whenever a boilerplate's `package.json` changes in
`server/lib/boilerplate.ts` or `server/templates/package.template.json`.
The server compares `/home/user/templates/VERSION` against its expected value
and logs a loud warning when the template is stale (delta `npm install` still
self-heals the difference).
