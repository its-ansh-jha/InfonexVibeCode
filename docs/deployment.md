# Production deployment

The EC2 server uses nginx in front of the `infonexagent` systemd service. Node serves the API and built client on port 5000.

```text
/opt/infonexagent/
  current -> releases/<release-name>
  releases/                         versioned application directories
  shared/                           persistent runtime configuration
```

The service runs `node dist/index.js` from `/opt/infonexagent/current`. Keep `client/`, `server/templates/`, and `server/skills/` in every release; some runtime operations read these files directly.

## Prepare and verify a release

1. Back up the active release and environment configuration to a private location.
2. Put the source into a new directory under `releases/` and configure its `.env` with the existing production values. Keep the systemd `EnvironmentFile` available at its configured location.
3. Run `npm ci`, `npm run check`, and `npm run build` in the new directory. When dependencies are identical, an existing dependency directory may be reused.
4. Check the built HTML, stylesheet, and JavaScript assets. Confirm that the client contains the configured public Clerk key.
5. Point `current` at the verified release using an atomic symlink replacement, then run `sudo systemctl restart infonexagent`.
6. Confirm `systemctl is-active infonexagent`, HTTP 200 for the home page, accessible built assets, and HTTP 401 for protected API routes without a session. Check application logs for startup failures.

Schema changes require a separate review and migration plan. A folder cleanup does not require a database migration.

## Rollback

Keep the prior release path. Restore the `current` symlink to that directory and restart `infonexagent`. Restore environment configuration from the private backup if it was changed. Keep shared databases and persistent project data intact.

## Maintenance scripts

Scripts in `scripts/` perform explicit maintenance operations; they are not required to start the website. `scripts/install-claude-termux.sh` installs a developer CLI on Android/Termux and is unrelated to production deployment.
