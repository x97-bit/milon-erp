/**
 * Trial Registration Router
 * Handles 7-day free trial signup - creates user account, store, and subscription
 * Users can login immediately after registration with their username + password
 */
import { z } from "zod";
import { router, publicProcedure, superAdminProcedure } from "./trpc";
import { sanitizeInput } from "./schemas";
import { db, schema } from "./db";
import { eq, desc, and, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import bcrypt from "bcryptjs";
import { TRPCError } from "@trpc/server";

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
  // Public: Register for a 7-day free trial with full account creation
  register: publicProcedure
    .input(
      z.object({
        fullName: z.string().min(2, "الاسم مطلوب").max(100, "الاسم طويل جداً").transform(sanitizeInput),
        username: z.string().min(3, "اسم المستخدم يجب أن يكون 3 أحرف على الأقل")
          .max(30, "اسم المستخدم طويل جداً")
          .regex(/^[a-zA-Z0-9_]+$/, "اسم المستخدم يجب أن يحتوي على أحرف إنجليزية وأرقام فقط"),
        password: z.string().min(6, "كلمة المرور يجب أن تكون 6 أحرف على الأقل").max(128, "كلمة المرور طويلة جداً"),
        confirmPassword: z.string().max(128).optional(),
        storeName: z.string().min(2, "اسم المتجر مطلوب").max(100, "اسم المتجر طويل جداً").transform(sanitizeInput),
        phone: z.string().min(10, "رقم الهاتف غير صحيح").max(20, "رقم الهاتف طويل جداً").regex(/^[0-9+\-\s()]+$/, "رقم الهاتف غير صالح"),
        email: z.string().max(255).email("البريد الإلكتروني غير صحيح").optional().or(z.literal("")),
        city: z.string().max(100).optional().transform(v => v ? sanitizeInput(v) : v),
        ref: z.string().max(50).optional(),
      }).strict() // SECURITY: Reject any unknown fields to prevent mass assignment / prototype pollution
    )
    .mutation(async ({ input }) => {
      // Check if username already exists
      const [existingUser] = await db.select().from(schema.users).where(eq(schema.users.username, input.username));
      if (existingUser) {
        // SECURITY: Return same response shape as success to prevent username enumeration
        // Add artificial delay to match the timing of a real registration (bcrypt + DB inserts)
        await new Promise(resolve => setTimeout(resolve, 800 + Math.random() * 400));
        return {
          success: true,
          username: input.username,
          trialEndDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
          message: "تم إنشاء حسابك بنجاح! يمكنك تسجيل الدخول الآن",
        };
        // NOTE: The user will try to login and fail, but the attacker cannot enumerate usernames
      }

      // Generate IDs
      const storeId = nanoid();
      const openId = `trial_${nanoid(12)}`;
      const subscriptionId = nanoid();
      const trialRegId = nanoid();
      const now = new Date();
      const trialEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000); // 7 days

      // Hash password
      const hashedPassword = await bcrypt.hash(input.password, 12);

      // Create store
      const slug = generateSlug(input.storeName) + "-" + nanoid(4);
      await db.insert(schema.stores).values({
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
        exchangeRate: "1480",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });

      // Create user account
      await db.insert(schema.users).values({
        openId,
        storeId,
        name: input.fullName,
        email: input.email || null,
        loginMethod: "credentials",
        role: "store_admin",
        username: input.username,
        password: hashedPassword,
        displayName: input.fullName,
        isActive: true,
        storeName: input.storeName,
        createdAt: now,
        updatedAt: now,
        lastSignedIn: now,
      });

      // Create trial subscription
      await db.insert(schema.subscriptions).values({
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
        notes: "7-day free trial",
        createdAt: now,
        updatedAt: now,
      });

      // Save to trial registrations for tracking
      await db.insert(schema.trialRegistrations).values({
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

      // If referral code provided, link to agent and record commission
      if (input.ref) {
        const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.referralCode, input.ref));
        if (agent && agent.isActive) {
          // Record a trial referral (no commission yet, just track the referral)
          // Status is 'referral' (not 'pending') since there's nothing to settle for free trials
          await db.insert(schema.agentCommissions).values({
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

          // Notify about referral
          try {
            await notifyOwner({
              title: "🔗 تسجيل عبر رابط إحالة",
              content: `الوكيل: ${agent.name}\nالمتجر: ${input.storeName}\nالمالك: ${input.fullName}\nالهاتف: ${input.phone}\n\nتم التسجيل عبر رابط الإحالة (تجربة مجانية)`,
            });
          } catch (e) {
            console.error("[Trial] Failed to notify about referral:", e);
          }
        }
      }

      // Notify the owner about the new trial signup
      try {
        await notifyOwner({
          title: "🆕 تسجيل تجربة جديد",
          content: `اسم: ${input.fullName}\nمستخدم: ${input.username}\nمتجر: ${input.storeName}\nهاتف: ${input.phone}\nمدينة: ${input.city || "غير محدد"}\nبريد: ${input.email || "غير محدد"}\n\nتم إنشاء الحساب تلقائياً - يمكنه الدخول الآن.`,
        });
      } catch (e) {
        console.error("[Trial] Failed to notify owner:", e);
      }

      return {
        success: true,
        username: input.username,
        trialEndDate: trialEnd.toISOString(),
        message: "تم إنشاء حسابك بنجاح! يمكنك تسجيل الدخول الآن",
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
    .mutation(async ({ input }) => {
      await db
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
        const [trial] = await db.select().from(schema.trialRegistrations)
          .where(eq(schema.trialRegistrations.id, input.id));

        if (trial?.convertedStoreId) {
          // Check if there's a referral commission record for this store
          const [referralComm] = await db.select().from(schema.agentCommissions)
            .where(and(
              eq(schema.agentCommissions.storeId, trial.convertedStoreId),
              eq(schema.agentCommissions.status, "referral")
            ))
            .limit(1);

          if (referralComm) {
            // Get agent details for commission calculation
            const [agent] = await db.select().from(schema.agents)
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
              await db.insert(schema.agentCommissions).values({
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
              await db.update(schema.agents).set({
                totalEarnings: sql`total_earnings + ${commissionAmount}`,
                pendingBalance: sql`pending_balance + ${ownerAmount}`,
                updatedAt: now,
              }).where(eq(schema.agents.id, agent.id));

              // Notify the agent about the conversion
              await db.insert(schema.agentNotifications).values({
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
              await db.update(schema.agentCommissions).set({
                status: "converted",
              }).where(eq(schema.agentCommissions.id, referralComm.id));
            }
          }
        }
      }

      return { success: true };
    }),
});
