/**
 * Trial Registration Router
 * Creates a store owner, store, subscription, membership, and audit record atomically.
 * New accounts use email + password; legacy username-shaped clients remain accepted.
 */
import { z } from "zod";
import { router, publicProcedure, superAdminProcedure } from "./trpc";
import { sanitizeInput } from "./schemas";
import { db, schema } from "./db";
import { eq, desc, and, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import bcrypt from "bcryptjs";
import { TRPCError } from "@trpc/server";
import { credentialVersion, generateToken, getRealClientIp, setSessionCookie } from "./auth";
import { registrationRateLimit } from "./middleware/trpcRateLimit";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { legacyStoreTransaction, type FinanceTx } from "./renewalRequestFinanceFence";

const TRIAL_DAYS = 3; // New public registrations only; persisted trial dates are unchanged.

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function normalizeRegistrationPhone(value: string): string {
  return value
    .trim()
    .replace(/[٠-٩]/g, digit => String(ARABIC_DIGITS.indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String(PERSIAN_DIGITS.indexOf(digit)))
    .replace(/[\s()\-]/g, "");
}

function hasLetterAndNumber(value: string): boolean {
  return /[A-Za-z\u0600-\u06FF]/.test(value) && /\d/.test(value);
}

const trialRegistrationInput = z.object({
  fullName: z.string().transform(sanitizeInput)
    .pipe(z.string().min(2, "الاسم مطلوب").max(100, "الاسم طويل جداً")),
  storeName: z.string().transform(sanitizeInput)
    .pipe(z.string().min(2, "اسم المتجر مطلوب").max(100, "اسم المتجر طويل جداً")),
  phone: z.string().min(10, "رقم الهاتف غير صحيح").max(30, "رقم الهاتف طويل جداً")
    .transform(normalizeRegistrationPhone)
    .refine(value => /^\+?\d{10,15}$/.test(value), "أدخل رقم هاتف صحيحاً"),
  email: z.string().trim().toLowerCase().max(100, "البريد الإلكتروني طويل جداً").email("البريد الإلكتروني غير صحيح").optional().or(z.literal("")),
  // Transitional support for cached clients. New registration UI never asks for a username.
  username: z.string().trim().toLowerCase().min(3).max(100)
    .regex(/^[a-zA-Z0-9_]+$/, "اسم المستخدم يجب أن يحتوي على أحرف إنجليزية وأرقام فقط")
    .optional(),
  password: z.string().min(8, "كلمة المرور يجب أن تكون 8 أحرف على الأقل").max(128, "كلمة المرور طويلة جداً")
    .refine(hasLetterAndNumber, "كلمة المرور يجب أن تحتوي على حرف ورقم"),
  confirmPassword: z.string().min(8).max(128),
  city: z.string().max(100).optional().transform(value => value ? sanitizeInput(value) : value),
  ref: z.string().max(50).optional(),
}).strict()
  .refine(data => Boolean(data.email || data.username), {
    message: "البريد الإلكتروني مطلوب",
    path: ["email"],
  })
  .refine(data => data.password === data.confirmPassword, {
    message: "كلمتا المرور غير متطابقتين",
    path: ["confirmPassword"],
  });

function isDuplicateKeyError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: string; message?: string };
  return candidate.code === "ER_DUP_ENTRY" || candidate.message?.includes("Duplicate entry") === true;
}

// Notify owner helper
async function notifyOwner({ title, content }: { title: string; content: string }): Promise<boolean> {
  const forgeBaseUrl = process.env.BUILT_IN_FORGE_API_URL;
  const forgeKey = process.env.BUILT_IN_FORGE_API_KEY;
  if (!forgeBaseUrl || !forgeKey) return false;
  try {
    const resp = await fetch(
      `${forgeBaseUrl}/webdevtoken.v1.WebDevService/SendNotification`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${forgeKey}`,
          "connect-protocol-version": "1",
        },
        body: JSON.stringify({ title, content }),
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}

// Generate a URL-friendly slug from store name
function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .substring(0, 50) || nanoid(8);
}

export const trialRouter = router({
  // Public: Register for a 3 × 24-hour free trial with full atomic account creation.
  register: publicProcedure
    .input(trialRegistrationInput)
    .use(registrationRateLimit)
    .mutation(async ({ input, ctx }) => {
      const loginIdentifier = input.email || input.username!;
      // Generate IDs
      const storeId = nanoid();
      const openId = `trial_${nanoid(12)}`;
      const subscriptionId = nanoid();
      const trialRegId = nanoid();
      const membershipId = nanoid();
      const now = new Date();
      const trialEnd = new Date(now.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);

      // Hash password
      const hashedPassword = await bcrypt.hash(input.password, 12);
      const slug = generateSlug(input.storeName) + "-" + nanoid(4);
      let referredAgentName: string | null = null;

      try {
        await db.transaction(async (tx) => {
          const [existingUser] = await tx.select({ openId: schema.users.openId })
            .from(schema.users)
            .where(input.email
              ? or(eq(schema.users.username, loginIdentifier), eq(schema.users.email, input.email))
              : eq(schema.users.username, loginIdentifier))
            .limit(1);
          if (existingUser) {
            throw new TRPCError({ code: "CONFLICT", message: input.email
              ? "هذا البريد الإلكتروني مرتبط بحساب موجود. سجّل الدخول أو استخدم بريداً آخر"
              : "اسم المستخدم مستخدم مسبقاً. اختر اسماً آخر" });
          }

          await tx.insert(schema.stores).values({
            id: storeId,
            name: input.storeName,
            slug,
            ownerOpenId: openId,
            phone: input.phone,
            email: input.email || null,
            city: input.city || null,
            country: "العراق",
            currency: "IQD",
            secondaryCurrency: "USD",
            isActive: true,
            createdAt: now,
            updatedAt: now,
          });

          await tx.insert(schema.users).values({
            openId,
            storeId,
            name: input.fullName,
            email: input.email || null,
            loginMethod: "credentials",
            role: "store_admin",
            username: loginIdentifier,
            password: hashedPassword,
            displayName: input.fullName,
            isActive: true,
            storeName: input.storeName,
            createdAt: now,
            updatedAt: now,
            lastSignedIn: now,
            lastLogin: now,
          });

          await tx.insert(schema.storeMembers).values({
            id: membershipId,
            storeId,
            userOpenId: openId,
            role: "owner",
            displayName: input.fullName,
            isActive: true,
            joinedAt: now,
            updatedAt: now,
          });

          await tx.insert(schema.subscriptions).values({
            id: subscriptionId,
            storeId,
            plan: "trial",
            status: "active",
            startDate: now,
            endDate: trialEnd,
            maxUsers: 5,
            maxProducts: 500,
            maxMonthlySales: 1000,
            storageQuotaMB: 500,
            features: JSON.stringify(["sales", "inventory", "suppliers", "maintenance", "reports", "warranty"]),
            amount: "0",
            currency: "USD",
            notes: `${TRIAL_DAYS}-day free trial`,
            createdAt: now,
            updatedAt: now,
          });

          await tx.insert(schema.trialRegistrations).values({
            id: trialRegId,
            fullName: input.fullName,
            storeName: input.storeName,
            phone: input.phone,
            email: input.email || null,
            city: input.city || null,
            trialStartDate: now,
            trialEndDate: trialEnd,
            status: "active",
            convertedStoreId: storeId,
          });

          if (input.ref) {
            const [agent] = await tx.select().from(schema.agents)
              .where(eq(schema.agents.referralCode, input.ref))
              .limit(1);
            if (agent?.isActive) {
              referredAgentName = agent.name;
              await tx.insert(schema.agentCommissions).values({
                id: nanoid(),
                agentId: agent.id,
                storeId,
                subscriptionId,
                saleAmount: "0",
                commissionAmount: "0",
                ownerAmount: "0",
                currency: "IQD",
                status: "referral",
                storeName: input.storeName,
                planName: "trial",
                type: "new_subscription",
                createdAt: now,
              });
            }
          }

          await tx.insert(schema.auditLog).values({
            id: nanoid(),
            storeId,
            userId: openId,
            action: "trial_registered",
            resource: "auth",
            resourceId: trialRegId,
            details: JSON.stringify({ plan: "trial", trialDays: TRIAL_DAYS }),
            ipAddress: getRealClientIp(ctx.req),
            userAgent: ctx.req.headers["user-agent"] || null,
            createdAt: now,
          });
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        if (isDuplicateKeyError(error)) {
          throw new TRPCError({ code: "CONFLICT", message: input.email
            ? "هذا البريد الإلكتروني مرتبط بحساب موجود. سجّل الدخول أو استخدم بريداً آخر"
            : "اسم المستخدم مستخدم مسبقاً. اختر اسماً آخر" });
        }
        console.error("[Trial] Atomic provisioning failed:", error);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر إنشاء الحساب حالياً. لم يتم حفظ أي بيانات جزئية" });
      }

      const token = generateToken({
        userId: openId,
        storeId,
        role: "store_admin",
        name: input.fullName,
        credentialVersion: credentialVersion(hashedPassword),
      });
      setSessionCookie(ctx.res, token, false);

      if (referredAgentName) {
        void notifyOwner({
          title: "🔗 تسجيل عبر رابط إحالة",
          content: `الوكيل: ${referredAgentName}\nالمتجر: ${input.storeName}\nالمالك: ${input.fullName}\nالهاتف: ${input.phone}\n\nتم التسجيل عبر رابط الإحالة (تجربة مجانية)`,
        });
      }

      // Notify the owner about the new trial signup
      void notifyOwner({
          title: "🆕 تسجيل تجربة جديد",
          content: `اسم: ${input.fullName}\nحساب: ${loginIdentifier}\nمتجر: ${input.storeName}\nهاتف: ${input.phone}\nمدينة: ${input.city || "غير محدد"}\nبريد: ${input.email || "غير محدد"}\n\nتم إنشاء الحساب تلقائياً - يمكنه الدخول الآن.`,
        });

      return {
        success: true,
        username: loginIdentifier,
        trialEndDate: trialEnd.toISOString(),
        message: "تم إنشاء حسابك وتسجيل دخولك بنجاح",
        user: {
          openId,
          username: loginIdentifier,
          displayName: input.fullName,
          role: "store_admin" as const,
          storeName: input.storeName,
          storeId,
          logoUrl: null,
        },
      };
    }),

  // Super Admin: List all trial registrations
  list: superAdminProcedure.query(async () => {
    const registrations = await db
      .select()
      .from(schema.trialRegistrations)
      .orderBy(desc(schema.trialRegistrations.createdAt));
    return registrations;
  }),

  // Super Admin: Update trial status
  updateStatus: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
        status: z.enum(["pending", "active", "expired", "converted"]),
        adminNotes: z.string().optional(),
        // For conversion: the paid amount and plan
        conversionAmount: z.number().optional(),
        conversionPlan: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const perform = async (executor: typeof db | FinanceTx) => {
      await executor
        .update(schema.trialRegistrations)
        .set({
          status: input.status,
          adminNotes: input.adminNotes || null,
          updatedAt: new Date(),
        })
        .where(eq(schema.trialRegistrations.id, input.id));

      // If status changed to 'converted', check if this trial was referred by an agent
      // and auto-create a real commission record
      if (input.status === "converted") {
        // Find the trial registration to get the storeId
        const [trial] = await executor.select().from(schema.trialRegistrations)
          .where(eq(schema.trialRegistrations.id, input.id));

        if (trial?.convertedStoreId) {
          // Check if there's a referral commission record for this store
          const [referralComm] = await executor.select().from(schema.agentCommissions)
            .where(and(
              eq(schema.agentCommissions.storeId, trial.convertedStoreId),
              eq(schema.agentCommissions.status, "referral")
            ))
            .limit(1);

          if (referralComm) {
            // Get agent details for commission calculation
            const [agent] = await executor.select().from(schema.agents)
              .where(eq(schema.agents.id, referralComm.agentId));

            if (agent && agent.isActive) {
              const saleAmount = input.conversionAmount || 50000; // default 50k IQD
              let commissionAmount: number;
              let ownerAmount: number;

              if (agent.commissionType === "fixed") {
                commissionAmount = parseFloat(agent.fixedCommission || "15000");
                ownerAmount = saleAmount - commissionAmount;
              } else {
                const rate = parseFloat(agent.commissionRate) / 100;
                commissionAmount = saleAmount * rate;
                ownerAmount = saleAmount - commissionAmount;
              }

              const now = new Date();

              // Create real commission record
              await executor.insert(schema.agentCommissions).values({
                id: nanoid(),
                agentId: agent.id,
                storeId: trial.convertedStoreId,
                saleAmount: saleAmount.toString(),
                commissionAmount: commissionAmount.toString(),
                ownerAmount: ownerAmount.toString(),
                currency: "IQD",
                status: "pending",
                storeName: trial.storeName,
                planName: input.conversionPlan || "basic",
                type: "new_subscription",
                createdAt: now,
              });

              // Update agent balances
              await executor.update(schema.agents).set({
                totalEarnings: sql`total_earnings + ${commissionAmount}`,
                pendingBalance: sql`pending_balance + ${ownerAmount}`,
                updatedAt: now,
              }).where(eq(schema.agents.id, agent.id));

              // Notify the agent about the conversion
              await executor.insert(schema.agentNotifications).values({
                id: nanoid(),
                agentId: agent.id,
                type: "trial_converted",
                title: "\u062a\u062d\u0648\u064a\u0644 \u062a\u062c\u0631\u0628\u0629 \u0645\u062c\u0627\u0646\u064a\u0629 \u0625\u0644\u0649 \u0627\u0634\u062a\u0631\u0627\u0643",
                message: `\u0627\u0644\u0645\u062a\u062c\u0631 "${trial.storeName}" \u0627\u0644\u0630\u064a \u0623\u062d\u0644\u062a\u0647 \u062a\u062d\u0648\u0651\u0644 \u0625\u0644\u0649 \u0627\u0634\u062a\u0631\u0627\u0643 \u0645\u062f\u0641\u0648\u0639! \u0639\u0645\u0648\u0644\u062a\u0643: ${commissionAmount.toLocaleString()} \u062f.\u0639`,
                relatedId: trial.convertedStoreId,
                amount: commissionAmount.toString(),
                isRead: false,
                createdAt: now,
              });

              // Update the referral record to mark it as converted
              await executor.update(schema.agentCommissions).set({
                status: "converted",
              }).where(eq(schema.agentCommissions.id, referralComm.id));
            }
          }
        }
      }

      return { success: true };
      };
      if (!renewalRequestsEnabled()) return perform(db);
      const [locator] = await db.select({ storeId: schema.trialRegistrations.convertedStoreId })
        .from(schema.trialRegistrations).where(eq(schema.trialRegistrations.id, input.id)).limit(1);
      // A historic convenience conversion is not a tracked activation service.
      // Missing store identity cannot safely authorize a financial operation.
      if (!locator?.storeId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "يلزم متجر مثبت؛ استخدم طلب التفعيل المتتبّع" });
      return legacyStoreTransaction(locator.storeId, input.status === "converted" ? "positive" : "metadata", ctx.user.userId, async tx => {
        const [trial] = await tx.select().from(schema.trialRegistrations)
          .where(eq(schema.trialRegistrations.id, input.id)).limit(1).for("update");
        if (!trial || trial.convertedStoreId !== locator.storeId) throw new TRPCError({ code: "CONFLICT" });
        return perform(tx);
      });
    }),
});
