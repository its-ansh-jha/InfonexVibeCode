// One-off migration: credits-based billing (credits_spent_micro + credit_transactions).
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

const statements = [
  `ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS credits_spent_micro integer NOT NULL DEFAULT 0`,
  `CREATE TABLE IF NOT EXISTS credit_transactions (
     id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
     user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     subscription_id varchar,
     type text NOT NULL,
     amount_micro integer NOT NULL,
     meta jsonb,
     created_at timestamp DEFAULT now() NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS credit_transactions_user_id_idx ON credit_transactions (user_id, created_at DESC)`,
  `UPDATE subscriptions SET
     credits_total = CASE plan
       WHEN 'free' THEN 5 WHEN 'starter' THEN 60
       WHEN 'pro' THEN 200 WHEN 'business' THEN 600 ELSE 5 END,
     credits_used = 0,
     credits_spent_micro = 0
   WHERE status = 'active'`,
];

(async () => {
  for (const sql of statements) {
    console.log(">", sql.replace(/\s+/g, " ").slice(0, 80));
    await pool.query(sql);
  }
  const r = await pool.query(
    "SELECT plan, count(*) AS subs, min(credits_total) AS total FROM subscriptions WHERE status='active' GROUP BY plan"
  );
  console.log("Active subscriptions after migration:", r.rows);
  await pool.end();
  console.log("MIGRATION OK");
})().catch((e) => {
  console.error("MIGRATION FAILED:", e.message);
  process.exit(1);
});
