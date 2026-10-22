// Database connection — DigitalOcean managed Postgres (standard pg driver).
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from "@shared/schema";

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

// DO managed databases require TLS. The connection URI carries sslmode=require,
// but node-postgres needs an explicit ssl option; the DO server cert chains to a
// CA that isn't always in the system store, so don't hard-fail on verification.
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

export const db = drizzle(pool, { schema });
