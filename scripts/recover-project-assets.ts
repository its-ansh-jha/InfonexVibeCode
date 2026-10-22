// One-off recovery: for projects matching a name pattern, reconnect to their
// last known E2B sandbox (if still alive) and persist any files that only
// exist in the sandbox into the files table.
// Usage: tsx scripts/recover-project-assets.ts '%paradise%'

import { db } from "../server/db";
import { projects } from "@shared/schema";
import { ilike } from "drizzle-orm";
import { storage } from "../server/storage";
import { connectToExistingSandbox } from "../server/lib/e2b";
import { syncSandboxFilesToStorage } from "../server/lib/sandboxSync";

async function main() {
  const pattern = process.argv[2] || "%paradise%";
  const rows = await db.select().from(projects).where(ilike(projects.name, pattern));
  console.log(`Matched ${rows.length} project(s) for pattern ${pattern}`);

  for (const project of rows) {
    console.log(`\nProject ${project.id} "${project.name}" sandbox=${project.sandboxId || "none"}`);
    const files = await storage.getFilesByProjectId(project.id);
    const binary = files.filter((f) => f.mimeType && !f.mimeType.startsWith("text/"));
    console.log(`  persisted files: ${files.length} (with mimeType set: ${binary.length})`);

    if (!project.sandboxId) {
      console.log("  no sandbox recorded — nothing to recover");
      continue;
    }
    const host = await connectToExistingSandbox(project.id, project.sandboxId);
    if (!host) {
      console.log("  sandbox is gone at E2B — files there are unrecoverable");
      continue;
    }
    console.log(`  sandbox alive (${host}) — syncing...`);
    const result = await syncSandboxFilesToStorage(project.id);
    console.log(`  synced ${result.synced.length} file(s), skipped ${result.skipped}`);
    for (const p of result.synced) console.log(`    + ${p}`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("Recovery failed:", err);
  process.exit(1);
});
