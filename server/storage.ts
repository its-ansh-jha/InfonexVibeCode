import {
  users, projects, messages, files, subscriptions, payments, deployments, creditTransactions,
  appBuilds, keystores,
  type User, type InsertUser,
  type Project, type InsertProject, type UpdateProject,
  type Message, type InsertMessage,
  type File, type InsertFile, type UpdateFile,
  type Subscription, type InsertSubscription,
  type Payment, type InsertPayment,
  type Deployment, type InsertDeployment, type UpdateDeployment,
  type CreditTransaction,
  type AppBuild, type InsertAppBuild,
  type Keystore, type InsertKeystore,
  PLAN_CONFIGS, type PlanType, CREDIT_MICROS
} from "@shared/schema";
import { db } from "./db";
import { eq, desc, and, gte, sql, count } from "drizzle-orm";

export interface IStorage {
  getUser(id: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  getUserByClerkId(clerkId: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  upsertClerkUser(input: {
    clerkId: string;
    email: string;
    displayName?: string | null;
    photoURL?: string | null;
  }): Promise<User>;
  
  getProject(id: string): Promise<Project | undefined>;
  getProjectBySandboxSubdomain(subdomain: string): Promise<Project | undefined>;
  getProjectsByUserId(userId: string): Promise<Project[]>;
  createProject(project: InsertProject): Promise<Project>;
  updateProject(id: string, project: UpdateProject): Promise<Project>;
  deleteProject(id: string): Promise<void>;
  
  getFile(id: string): Promise<File | undefined>;
  getFilesByProjectId(projectId: string): Promise<File[]>;
  getFileByPath(projectId: string, path: string): Promise<File | undefined>;
  createFile(file: InsertFile): Promise<File>;
  updateFile(id: string, file: UpdateFile): Promise<File>;
  deleteFile(id: string): Promise<void>;
  deleteFilesByProjectId(projectId: string): Promise<void>;
  
  getMessagesByProjectId(projectId: string): Promise<Message[]>;
  getMessage(id: string): Promise<Message | undefined>;
  createMessage(message: InsertMessage): Promise<Message>;
  updateMessage(id: string, patch: Partial<Pick<Message, "content" | "toolCalls" | "actions" | "isStreaming">>): Promise<Message>;
  recoverStuckStreamingMessages(maxAgeSec?: number): Promise<number>;

  getActiveSubscription(userId: string): Promise<Subscription | undefined>;
  createSubscription(sub: InsertSubscription): Promise<Subscription>;
  upgradeSubscription(userId: string, plan: PlanType): Promise<Subscription>;
  addCredits(subscriptionId: string, credits: number): Promise<Subscription>;
  incrementCreditsUsed(subscriptionId: string): Promise<Subscription>;
  spendCreditsMicro(subscriptionId: string, userId: string, amountMicro: number, type: string, meta?: any): Promise<Subscription>;
  getCreditBalanceMicro(subscription: Subscription): number;
  getCreditTransactionsByUserId(userId: string, limit?: number): Promise<CreditTransaction[]>;
  getCreditSpendBreakdown(userId: string, since: Date): Promise<{ type: string; totalMicro: number; count: number }[]>;
  resetSubscriptionCycle(subscriptionId: string, plan: PlanType): Promise<Subscription>;

  createPayment(payment: InsertPayment): Promise<Payment>;
  getPaymentByOrderId(orderId: string): Promise<Payment | undefined>;
  updatePaymentStatus(orderId: string, status: string, cfOrderId?: string): Promise<Payment>;
  getPaymentsByUserId(userId: string): Promise<Payment[]>;

  getUserProjectCount(userId: string): Promise<number>;

  createDeployment(deployment: InsertDeployment): Promise<Deployment>;
  getDeployment(id: string): Promise<Deployment | undefined>;
  getDeploymentsByProjectId(projectId: string): Promise<Deployment[]>;
  getDeploymentsByCustomDomain(customDomain: string): Promise<Deployment[]>;
  getDeploymentsByUserCustomDomain(userCustomDomain: string): Promise<Deployment[]>;
  updateDeployment(id: string, patch: UpdateDeployment): Promise<Deployment>;
  deleteDeployment(id: string): Promise<void>;

  createAppBuild(build: InsertAppBuild): Promise<AppBuild>;
  getAppBuild(id: string): Promise<AppBuild | undefined>;
  getAppBuildsByProjectId(projectId: string): Promise<AppBuild[]>;
  getLatestAppBuild(projectId: string): Promise<AppBuild | undefined>;
  updateAppBuild(id: string, patch: Partial<Pick<AppBuild, "status" | "remoteBuildId" | "apkSize" | "logTail" | "error" | "completedAt">>): Promise<AppBuild>;

  getKeystore(projectId: string): Promise<Keystore | undefined>;
  saveKeystore(keystore: InsertKeystore): Promise<Keystore>;
}

export class DatabaseStorage implements IStorage {
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user || undefined;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user || undefined;
  }

  async getUserByClerkId(clerkId: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.clerkId, clerkId));
    return user || undefined;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db
      .insert(users)
      .values(insertUser)
      .onConflictDoUpdate({
        target: users.id,
        set: {
          displayName: insertUser.displayName,
          photoURL: insertUser.photoURL,
        },
      })
      .returning();
    return user;
  }

  async upsertClerkUser(input: {
    clerkId: string;
    email: string;
    displayName?: string | null;
    photoURL?: string | null;
  }): Promise<User> {
    // 1) Existing Clerk-linked user?
    const existingByClerk = await this.getUserByClerkId(input.clerkId);
    if (existingByClerk) {
      // Refresh profile fields on each sign-in.
      const [updated] = await db
        .update(users)
        .set({
          email: input.email,
          displayName: input.displayName ?? existingByClerk.displayName,
          photoURL: input.photoURL ?? existingByClerk.photoURL,
        })
        .where(eq(users.id, existingByClerk.id))
        .returning();
      return updated;
    }

    // 2) Legacy Firebase user matched by email — backfill clerk_id and keep their data.
    const existingByEmail = await this.getUserByEmail(input.email);
    if (existingByEmail) {
      const [linked] = await db
        .update(users)
        .set({
          clerkId: input.clerkId,
          displayName: input.displayName ?? existingByEmail.displayName,
          photoURL: input.photoURL ?? existingByEmail.photoURL,
        })
        .where(eq(users.id, existingByEmail.id))
        .returning();
      return linked;
    }

    // 3) Brand new user — use Clerk's ID as the internal ID too.
    const [created] = await db
      .insert(users)
      .values({
        id: input.clerkId,
        clerkId: input.clerkId,
        email: input.email,
        displayName: input.displayName ?? null,
        photoURL: input.photoURL ?? null,
      })
      .returning();
    return created;
  }

  async getProject(id: string): Promise<Project | undefined> {
    const [project] = await db.select().from(projects).where(eq(projects.id, id));
    return project || undefined;
  }

  async getProjectBySandboxSubdomain(subdomain: string): Promise<Project | undefined> {
    const [project] = await db.select().from(projects).where(eq(projects.sandboxSubdomain, subdomain));
    return project || undefined;
  }

  async getProjectsByUserId(userId: string): Promise<Project[]> {
    return await db
      .select()
      .from(projects)
      .where(eq(projects.userId, userId))
      .orderBy(desc(projects.updatedAt));
  }

  async createProject(project: InsertProject): Promise<Project> {
    const [newProject] = await db
      .insert(projects)
      .values(project)
      .returning();
    return newProject;
  }

  async updateProject(id: string, project: UpdateProject): Promise<Project> {
    const [updatedProject] = await db
      .update(projects)
      .set({ ...project, updatedAt: new Date() })
      .where(eq(projects.id, id))
      .returning();
    return updatedProject;
  }

  async deleteProject(id: string): Promise<void> {
    await db.delete(projects).where(eq(projects.id, id));
  }

  async getFile(id: string): Promise<File | undefined> {
    const [file] = await db.select().from(files).where(eq(files.id, id));
    return file || undefined;
  }

  async getFilesByProjectId(projectId: string): Promise<File[]> {
    return await db
      .select()
      .from(files)
      .where(eq(files.projectId, projectId))
      .orderBy(files.path);
  }

  async getFileByPath(projectId: string, path: string): Promise<File | undefined> {
    const [file] = await db
      .select()
      .from(files)
      .where(and(eq(files.projectId, projectId), eq(files.path, path)));
    return file || undefined;
  }

  async createFile(file: InsertFile): Promise<File> {
    const [newFile] = await db
      .insert(files)
      .values(file)
      .returning();
    return newFile;
  }

  async updateFile(id: string, file: UpdateFile): Promise<File> {
    const [updatedFile] = await db
      .update(files)
      .set({ ...file, updatedAt: new Date() })
      .where(eq(files.id, id))
      .returning();
    return updatedFile;
  }

  async deleteFile(id: string): Promise<void> {
    await db.delete(files).where(eq(files.id, id));
  }

  async deleteFilesByProjectId(projectId: string): Promise<void> {
    await db.delete(files).where(eq(files.projectId, projectId));
  }

  async getMessagesByProjectId(projectId: string): Promise<Message[]> {
    return await db
      .select()
      .from(messages)
      .where(eq(messages.projectId, projectId))
      .orderBy(messages.createdAt);
  }

  async getMessage(id: string): Promise<Message | undefined> {
    const [message] = await db
      .select()
      .from(messages)
      .where(eq(messages.id, id));
    return message;
  }

  async createMessage(message: InsertMessage): Promise<Message> {
    const [newMessage] = await db
      .insert(messages)
      .values(message)
      .returning();
    return newMessage;
  }

  async updateMessage(
    id: string,
    patch: Partial<Pick<Message, "content" | "toolCalls" | "actions" | "isStreaming">>
  ): Promise<Message> {
    const [updated] = await db
      .update(messages)
      .set(patch as any)
      .where(eq(messages.id, id))
      .returning();
    return updated;
  }

  // Mark messages flagged as streaming but older than `maxAgeSec` as no
  // longer streaming. Used at server startup to clean up zombie messages
  // left behind when the dev server crashed mid-generation.
  async recoverStuckStreamingMessages(maxAgeSec: number = 120): Promise<number> {
    const result = await db
      .update(messages)
      .set({ isStreaming: false } as any)
      .where(
        and(
          eq(messages.isStreaming, true),
          sql`${messages.createdAt} < NOW() - INTERVAL '1 second' * ${maxAgeSec}`,
        ),
      )
      .returning({ id: messages.id });
    return result.length;
  }

  async getActiveSubscription(userId: string): Promise<Subscription | undefined> {
    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, userId), eq(subscriptions.status, "active")))
      .orderBy(desc(subscriptions.createdAt))
      .limit(1);
    return sub || undefined;
  }

  async createSubscription(sub: InsertSubscription): Promise<Subscription> {
    await db
      .update(subscriptions)
      .set({ status: "expired" })
      .where(and(eq(subscriptions.userId, sub.userId), eq(subscriptions.status, "active")));

    const [newSub] = await db
      .insert(subscriptions)
      .values(sub)
      .returning();
    return newSub;
  }

  async upgradeSubscription(userId: string, plan: PlanType): Promise<Subscription> {
    const planConfig = PLAN_CONFIGS[plan];
    const now = new Date();
    const nextMonth = new Date(now);
    nextMonth.setMonth(nextMonth.getMonth() + 1);

    const existing = await this.getActiveSubscription(userId);
    if (existing) {
      const [updated] = await db
        .update(subscriptions)
        .set({
          plan,
          creditsTotal: planConfig.credits,
          creditsUsed: 0,
          creditsSpentMicro: 0,
          billingCycleStart: now,
          billingCycleEnd: nextMonth,
        })
        .where(eq(subscriptions.id, existing.id))
        .returning();
      return updated;
    }

    return this.createSubscription({
      userId,
      plan,
      status: "active",
      creditsTotal: planConfig.credits,
      creditsUsed: 0,
      billingCycleStart: now,
      billingCycleEnd: nextMonth,
    });
  }

  async addCredits(subscriptionId: string, credits: number): Promise<Subscription> {
    const [updated] = await db
      .update(subscriptions)
      .set({ creditsTotal: sql`${subscriptions.creditsTotal} + ${credits}` })
      .where(eq(subscriptions.id, subscriptionId))
      .returning();
    if (!updated) {
      throw new Error("Subscription not found");
    }
    await db.insert(creditTransactions).values({
      userId: updated.userId,
      subscriptionId,
      type: "topup",
      amountMicro: credits * CREDIT_MICROS,
      meta: { credits },
    });
    return updated;
  }

  async incrementCreditsUsed(subscriptionId: string): Promise<Subscription> {
    const [updated] = await db
      .update(subscriptions)
      .set({ creditsUsed: sql`${subscriptions.creditsUsed} + 1` })
      .where(and(
        eq(subscriptions.id, subscriptionId),
        sql`${subscriptions.creditsUsed} < ${subscriptions.creditsTotal}`
      ))
      .returning();
    if (!updated) {
      throw new Error("Credit limit reached");
    }
    return updated;
  }

  getCreditBalanceMicro(subscription: Subscription): number {
    return subscription.creditsTotal * CREDIT_MICROS - (subscription.creditsSpentMicro || 0);
  }

  // Atomically deduct micro-credits from the wallet and write a ledger row.
  // Allows the balance to dip below zero on the final charge of an in-flight
  // run (the pre-check gates new work), but refuses when already at/below 0.
  async spendCreditsMicro(
    subscriptionId: string,
    userId: string,
    amountMicro: number,
    type: string,
    meta?: any,
  ): Promise<Subscription> {
    const spend = Math.max(0, Math.round(amountMicro));
    const [updated] = await db
      .update(subscriptions)
      .set({ creditsSpentMicro: sql`${subscriptions.creditsSpentMicro} + ${spend}` })
      .where(eq(subscriptions.id, subscriptionId))
      .returning();
    if (!updated) {
      throw new Error("Subscription not found");
    }
    await db.insert(creditTransactions).values({
      userId,
      subscriptionId,
      type,
      amountMicro: -spend,
      meta: meta ?? null,
    });
    return updated;
  }

  async getCreditTransactionsByUserId(userId: string, limit = 50): Promise<CreditTransaction[]> {
    return await db
      .select()
      .from(creditTransactions)
      .where(eq(creditTransactions.userId, userId))
      .orderBy(desc(creditTransactions.createdAt))
      .limit(limit);
  }

  async getCreditSpendBreakdown(userId: string, since: Date): Promise<{ type: string; totalMicro: number; count: number }[]> {
    const rows = await db
      .select({
        type: creditTransactions.type,
        totalMicro: sql<number>`COALESCE(SUM(-${creditTransactions.amountMicro}), 0)`,
        count: count(),
      })
      .from(creditTransactions)
      .where(and(
        eq(creditTransactions.userId, userId),
        gte(creditTransactions.createdAt, since),
        sql`${creditTransactions.amountMicro} < 0`,
      ))
      .groupBy(creditTransactions.type);
    return rows.map((r) => ({ type: r.type, totalMicro: Number(r.totalMicro), count: Number(r.count) }));
  }

  async resetSubscriptionCycle(subscriptionId: string, plan: PlanType): Promise<Subscription> {
    const config = PLAN_CONFIGS[plan];
    const now = new Date();
    const nextMonth = new Date(now);
    nextMonth.setMonth(nextMonth.getMonth() + 1);

    const [updated] = await db
      .update(subscriptions)
      .set({
        creditsUsed: 0,
        creditsSpentMicro: 0,
        creditsTotal: config.credits,
        billingCycleStart: now,
        billingCycleEnd: nextMonth,
      })
      .where(eq(subscriptions.id, subscriptionId))
      .returning();
    return updated;
  }

  async createPayment(payment: InsertPayment): Promise<Payment> {
    const [newPayment] = await db
      .insert(payments)
      .values(payment)
      .returning();
    return newPayment;
  }

  async getPaymentByOrderId(orderId: string): Promise<Payment | undefined> {
    const [payment] = await db
      .select()
      .from(payments)
      .where(eq(payments.cashfreeOrderId, orderId));
    return payment || undefined;
  }

  async updatePaymentStatus(orderId: string, status: string, cfOrderId?: string): Promise<Payment> {
    const updateData: any = { status };
    if (cfOrderId) updateData.cfOrderId = cfOrderId;
    
    const [updated] = await db
      .update(payments)
      .set(updateData)
      .where(eq(payments.cashfreeOrderId, orderId))
      .returning();
    return updated;
  }

  async getPaymentsByUserId(userId: string): Promise<Payment[]> {
    return await db
      .select()
      .from(payments)
      .where(eq(payments.userId, userId))
      .orderBy(desc(payments.createdAt));
  }

  async getUserProjectCount(userId: string): Promise<number> {
    const [result] = await db
      .select({ value: count() })
      .from(projects)
      .where(eq(projects.userId, userId));
    return result?.value || 0;
  }

  async createDeployment(deployment: InsertDeployment): Promise<Deployment> {
    const [row] = await db.insert(deployments).values(deployment).returning();
    return row;
  }

  async getDeployment(id: string): Promise<Deployment | undefined> {
    const [row] = await db.select().from(deployments).where(eq(deployments.id, id));
    return row || undefined;
  }

  async getDeploymentsByProjectId(projectId: string): Promise<Deployment[]> {
    return await db
      .select()
      .from(deployments)
      .where(eq(deployments.projectId, projectId))
      .orderBy(desc(deployments.createdAt));
  }

  async getDeploymentsByCustomDomain(customDomain: string): Promise<Deployment[]> {
    return await db
      .select()
      .from(deployments)
      .where(eq(deployments.customDomain, customDomain))
      .orderBy(desc(deployments.createdAt));
  }

  async getDeploymentsByUserCustomDomain(userCustomDomain: string): Promise<Deployment[]> {
    return await db
      .select()
      .from(deployments)
      .where(eq(deployments.userCustomDomain, userCustomDomain))
      .orderBy(desc(deployments.createdAt));
  }

  async updateDeployment(id: string, patch: UpdateDeployment): Promise<Deployment> {
    const [row] = await db
      .update(deployments)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(deployments.id, id))
      .returning();
    return row;
  }

  async deleteDeployment(id: string): Promise<void> {
    await db.delete(deployments).where(eq(deployments.id, id));
  }

  async createAppBuild(build: InsertAppBuild): Promise<AppBuild> {
    const [row] = await db.insert(appBuilds).values(build).returning();
    return row;
  }

  async getAppBuild(id: string): Promise<AppBuild | undefined> {
    const [row] = await db.select().from(appBuilds).where(eq(appBuilds.id, id));
    return row || undefined;
  }

  async getAppBuildsByProjectId(projectId: string): Promise<AppBuild[]> {
    return await db
      .select()
      .from(appBuilds)
      .where(eq(appBuilds.projectId, projectId))
      .orderBy(desc(appBuilds.createdAt));
  }

  async getLatestAppBuild(projectId: string): Promise<AppBuild | undefined> {
    const [row] = await db
      .select()
      .from(appBuilds)
      .where(eq(appBuilds.projectId, projectId))
      .orderBy(desc(appBuilds.createdAt))
      .limit(1);
    return row || undefined;
  }

  async updateAppBuild(id: string, patch: Partial<Pick<AppBuild, "status" | "remoteBuildId" | "apkSize" | "logTail" | "error" | "completedAt">>): Promise<AppBuild> {
    const [row] = await db
      .update(appBuilds)
      .set(patch)
      .where(eq(appBuilds.id, id))
      .returning();
    return row;
  }

  async getKeystore(projectId: string): Promise<Keystore | undefined> {
    const [row] = await db.select().from(keystores).where(eq(keystores.projectId, projectId));
    return row || undefined;
  }

  async saveKeystore(keystore: InsertKeystore): Promise<Keystore> {
    const [row] = await db
      .insert(keystores)
      .values(keystore)
      .onConflictDoNothing({ target: keystores.projectId })
      .returning();
    if (row) return row;
    // Already escrowed — the existing row is authoritative, never overwrite.
    const existing = await this.getKeystore(keystore.projectId);
    return existing!;
  }
}

export const storage = new DatabaseStorage();
