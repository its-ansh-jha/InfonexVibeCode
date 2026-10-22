// One-off: delete sandbox shell-environment files (.bashrc, .profile, ...)
// that the file sync accidentally persisted into projects before they were
// excluded. Usage: tsx scripts/cleanup-sandbox-env-files.ts

import { db } from "../server/db";
import { files } from "@shared/schema";
import { inArray } from "drizzle-orm";
import { SANDBOX_ENV_FILES } from "../server/lib/sandboxSync";

async function main() {
  const removed = await db
    .delete(files)
    .where(inArray(files.path, SANDBOX_ENV_FILES))
    .returning({ projectId: files.projectId, path: files.path });

  console.log(`Removed ${removed.length} sandbox env file record(s)`);
  for (const row of removed) console.log(`  - ${row.projectId} ${row.path}`);
  process.exit(0);
}

main().catch((err) => {
  console.error("Cleanup failed:", err);
  process.exit(1);
});
