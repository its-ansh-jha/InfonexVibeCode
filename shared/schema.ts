import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, jsonb, integer, boolean } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("users", {
  id: varchar("id").primaryKey(),
  clerkId: text("clerk_id").unique(),
  email: text("email").notNull().unique(),
  displayName: text("display_name"),
  photoURL: text("photo_url"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const projects = pgTable("projects", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  // 'web' (default) or 'mobile' (Expo / React Native — phone-frame preview + APK builds)
  projectType: text("project_type").notNull().default("web"),
  sandboxId: text("sandbox_id"),
  sandboxUrl: text("sandbox_url"),
  // Stable random token for the branded preview domain ({token}.sandbox.infonex.tech)
  sandboxSubdomain: text("sandbox_subdomain").unique(),
  workflowCommand: text("workflow_command"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const files = pgTable("files", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  path: text("path").notNull(),
  content: text("content").notNull().default(''),
  size: integer("size"),
  mimeType: text("mime_type"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const messages = pgTable("messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  toolCalls: jsonb("tool_calls"),
  actions: jsonb("actions"),
  attachments: jsonb("attachments"),
  costMicroUsd: integer("cost_micro_usd").notNull().default(0),
  isStreaming: boolean("is_streaming").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const subscriptions = pgTable("subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  plan: text("plan").notNull().default("free"),
  status: text("status").notNull().default("active"),
  creditsTotal: integer("credits_total").notNull().default(5),
  creditsUsed: integer("credits_used").notNull().default(0),
  // Fractional credit spending, in micro-credits (1 credit = CREDIT_MICROS).
  // Balance = creditsTotal * CREDIT_MICROS - creditsSpentMicro.
  creditsSpentMicro: integer("credits_spent_micro").notNull().default(0),
  walletGrantedMicroUsd: integer("wallet_granted_micro_usd").notNull().default(0),
  walletSpentMicroUsd: integer("wallet_spent_micro_usd").notNull().default(0),
  billingCycleStart: timestamp("billing_cycle_start").defaultNow().notNull(),
  billingCycleEnd: timestamp("billing_cycle_end").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Every credit movement (spend or grant) gets a ledger row so the billing UI
// can show a usage breakdown (AI vs deployments vs top-ups).
export const creditTransactions = pgTable("credit_transactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  subscriptionId: varchar("subscription_id"),
  type: text("type").notNull(), // ai_message | deployment | topup | plan_grant
  amountMicro: integer("amount_micro").notNull(), // negative = spend, positive = grant
  meta: jsonb("meta"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const payments = pgTable("payments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  cashfreeOrderId: text("cashfree_order_id").notNull(),
  cfOrderId: text("cf_order_id"),
  amount: integer("amount").notNull(),
  currency: text("currency").notNull().default("INR"),
  plan: text("plan").notNull(),
  status: text("status").notNull().default("pending"),
  paymentSessionId: text("payment_session_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const deployments = pgTable("deployments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pending"),
  provider: text("provider").notNull().default("digitalocean"),
  region: text("region"),
  instanceId: text("instance_id"),
  instanceType: text("instance_type").notNull().default("t3.micro"),
  publicIp: text("public_ip"),
  publicDns: text("public_dns"),
  previewUrl: text("preview_url"),
  sshUser: text("ssh_user").notNull().default("ubuntu"),
  sshPrivateKey: text("ssh_private_key"),
  securityGroupId: text("security_group_id"),
  keyName: text("key_name"),
  customDomain: text("custom_domain"),
  userCustomDomain: text("user_custom_domain"),
  userCustomDomainStatus: text("user_custom_domain_status"),
  userCustomDomainTarget: text("user_custom_domain_target"),
  userCustomDomainVerifiedAt: timestamp("user_custom_domain_verified_at"),
  userCustomDomainError: text("user_custom_domain_error"),
  workflowCommand: text("workflow_command"),
  lastError: text("last_error"),
  lastSyncedAt: timestamp("last_synced_at"),
  boilerplateType: text("boilerplate_type"),
  repoUrl: text("repo_url"),
  repoOwner: text("repo_owner"),
  repoName: text("repo_name"),
  commitSha: text("commit_sha"),
  providerAppId: text("provider_app_id"),
  liveUrl: text("live_url"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Native Android APK builds for mobile (Expo) projects, executed on the
// dedicated build droplet. logTail keeps only the last ~200 lines.
export const appBuilds = pgTable("app_builds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("queued"), // queued | building | success | failed
  versionCode: integer("version_code").notNull().default(1),
  remoteBuildId: text("remote_build_id"),
  apkSize: integer("apk_size"),
  logTail: text("log_tail"),
  error: text("error"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
});

// Escrow of per-project Android signing keystores. The droplet copy is a
// working copy; this row is authoritative — losing the keystore would make
// app updates uninstallable over previous installs.
export const keystores = pgTable("keystores", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").notNull().unique().references(() => projects.id, { onDelete: "cascade" }),
  jksBase64: text("jks_base64").notNull(),
  storePass: text("store_pass").notNull(),
  keyPass: text("key_pass").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({  projects: many(projects),
  subscriptions: many(subscriptions),
  payments: many(payments),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  user: one(users, {
    fields: [projects.userId],
    references: [users.id],
  }),
  files: many(files),
  messages: many(messages),
  deployments: many(deployments),
  appBuilds: many(appBuilds),
}));

export const appBuildsRelations = relations(appBuilds, ({ one }) => ({
  project: one(projects, {
    fields: [appBuilds.projectId],
    references: [projects.id],
  }),
}));

export const keystoresRelations = relations(keystores, ({ one }) => ({
  project: one(projects, {
    fields: [keystores.projectId],
    references: [projects.id],
  }),
}));

export const deploymentsRelations = relations(deployments, ({ one }) => ({
  project: one(projects, {
    fields: [deployments.projectId],
    references: [projects.id],
  }),
}));

export const filesRelations = relations(files, ({ one }) => ({
  project: one(projects, {
    fields: [files.projectId],
    references: [projects.id],
  }),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  project: one(projects, {
    fields: [messages.projectId],
    references: [projects.id],
  }),
}));

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  user: one(users, {
    fields: [subscriptions.userId],
    references: [users.id],
  }),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  user: one(users, {
    fields: [payments.userId],
    references: [users.id],
  }),
}));

export const insertUserSchema = createInsertSchema(users).omit({
  createdAt: true,
});

export const insertProjectSchema = createInsertSchema(projects).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertFileSchema = createInsertSchema(files).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
  createdAt: true,
});

export const insertSubscriptionSchema = createInsertSchema(subscriptions).omit({
  id: true,
  createdAt: true,
});

export const insertPaymentSchema = createInsertSchema(payments).omit({
  id: true,
  createdAt: true,
});

export const insertDeploymentSchema = createInsertSchema(deployments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertAppBuildSchema = createInsertSchema(appBuilds).omit({
  id: true,
  createdAt: true,
  completedAt: true,
});

export const insertKeystoreSchema = createInsertSchema(keystores).omit({
  id: true,
  createdAt: true,
});

export const updateProjectSchema = insertProjectSchema.partial();
export const updateFileSchema = insertFileSchema.partial();
export const updateDeploymentSchema = insertDeploymentSchema.partial();

// === CREDIT SYSTEM ===
// Everything is billed in credits. 1 credit is stored as CREDIT_MICROS
// micro-credits so AI usage can be charged fractionally by actual work.
export const CREDIT_MICROS = 1_000_000;
export const CREDIT_PRICE_USD = 0.6; // pay-as-you-go top-up price per credit
export const CREDIT_PRICE_INR = 50;

// AI usage pricing: charged per agent run based on the work it did.
// cost = base + iterations*perIteration + estOutputTokens/1000*perKToken
//        + toolCalls*perToolCall, all times the mode multiplier,
// clamped to [min, max].
export const AI_USAGE_PRICING = {
  baseMicro: 300_000,          // 0.30 credit just to invoke the agent
  perIterationMicro: 80_000,   // 0.08 credit per extra agent loop iteration
  perKTokenMicro: 60_000,      // 0.06 credit per ~1K generated tokens
  perToolCallMicro: 15_000,    // 0.015 credit per tool execution
  minMicro: 300_000,           // never less than 0.30 credit
  maxMicro: 8_000_000,         // never more than 8 credits per message
  modeMultipliers: { lite: 1, economy: 1.25, power: 2 } as Record<string, number>,
  reasoningMultiplier: 1.5,    // extended thinking costs 1.5x
} as const;

// Deployments: flat charge per deploy/redeploy to production.
export const DEPLOYMENT_COST_MICRO = 1_000_000; // 1 credit per deployment

export const PLAN_CONFIGS = {
  free: {
    name: "Free",
    price: 0,
    credits: 3,
    maxProjects: 2,
    features: ["3 credits/month", "2 projects", "Pay only for the AI work you use", "Community support"],
  },
  starter: {
    name: "Starter",
    price: 499,
    credits: 12,
    maxProjects: 5,
    features: ["12 credits/month", "5 projects", "All frameworks & templates", "Code analysis tools", "Email support"],
  },
  pro: {
    name: "Pro",
    price: 1499,
    credits: 40,
    maxProjects: -1,
    features: ["40 credits/month", "Unlimited projects", "All frameworks & integrations", "Vision & image analysis", "Priority support", "Extended thinking mode"],
  },
  business: {
    name: "Business",
    price: 3999,
    credits: 115,
    maxProjects: -1,
    features: ["115 credits/month", "Unlimited projects", "All features included", "Vision & image analysis", "Dedicated support", "Extended thinking mode", "API access"],
  },
} as const;

export type PlanType = keyof typeof PLAN_CONFIGS;

export type CreditTransaction = typeof creditTransactions.$inferSelect;

export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;

export type Project = typeof projects.$inferSelect;
export type InsertProject = z.infer<typeof insertProjectSchema>;
export type UpdateProject = z.infer<typeof updateProjectSchema>;

export type File = typeof files.$inferSelect;
export type InsertFile = z.infer<typeof insertFileSchema>;
export type UpdateFile = z.infer<typeof updateFileSchema>;

export type Message = typeof messages.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;

export type Subscription = typeof subscriptions.$inferSelect;
export type InsertSubscription = z.infer<typeof insertSubscriptionSchema>;

export type Payment = typeof payments.$inferSelect;
export type InsertPayment = z.infer<typeof insertPaymentSchema>;

export type Deployment = typeof deployments.$inferSelect;
export type InsertDeployment = z.infer<typeof insertDeploymentSchema>;
export type UpdateDeployment = z.infer<typeof updateDeploymentSchema>;

export type AppBuild = typeof appBuilds.$inferSelect;
export type InsertAppBuild = z.infer<typeof insertAppBuildSchema>;

export type Keystore = typeof keystores.$inferSelect;
export type InsertKeystore = z.infer<typeof insertKeystoreSchema>;
