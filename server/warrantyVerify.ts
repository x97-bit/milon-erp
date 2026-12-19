/**
 * Public warranty verification endpoint.
 * Sequential warranty numbers are legacy identifiers, not authentication secrets.
 * Keep invalid responses uniform and expose only the minimum verification result.
 */
import type { Request, Response } from "express";
import { db } from "./db";
import * as schema from "../drizzle/schema";
import { eq } from "drizzle-orm";
import { isWarrantyVerifyKeyEnforced, verifyWarrantyVerifyKey } from "./warrantyVerifyKey";

const INVALID_RESPONSE = {
  success: false,
  verified: false,
  error: "تعذر التحقق من رقم الضمان",
} as const;

export async function warrantyVerifyHandler(req: Request, res: Response) {
  try {
    const warrantyNumber = String(req.params.warrantyNumber || "").trim();
    if (!/^WR-\d{4}-\d{4,10}$/i.test(warrantyNumber)) {
      return res.status(200).json(INVALID_RESPONSE);
    }

    // TEN-06: warranty numbers are store-local and sequential, so one number can exist in many
    // stores. Resolve the store through the signed key in the QR link; never pick an arbitrary one.
    const rows = await db.select({
      storeId: schema.warranties.storeId,
      warrantyNumber: schema.warranties.warrantyNumber,
      status: schema.warranties.status,
      warrantyType: schema.warranties.warrantyType,
      startDate: schema.warranties.startDate,
      endDate: schema.warranties.endDate,
      durationDays: schema.warranties.durationDays,
    }).from(schema.warranties)
      .where(eq(schema.warranties.warrantyNumber, warrantyNumber))
      .limit(10);
    const presentedKey = typeof req.query?.k === "string" ? req.query.k : undefined;
    let warranty: (typeof rows)[number] | undefined;
    if (presentedKey !== undefined) {
      warranty = rows.find(r => verifyWarrantyVerifyKey(presentedKey, r.storeId, r.warrantyNumber));
    } else if (!isWarrantyVerifyKeyEnforced() && rows.length === 1) {
      // Legacy keyless link: accepted only while the number is unambiguous and enforcement is off.
      warranty = rows[0];
    }
    if (!warranty) {
      return res.status(200).json(INVALID_RESPONSE);
    }

    const endDate = new Date(`${warranty.endDate}T00:00:00Z`);
    const today = new Date();
    const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    const daysRemaining = Math.ceil((endDate.getTime() - todayUtc) / 86_400_000);
    const currentStatus = warranty.status === "active" && daysRemaining < 0 ? "expired" : warranty.status;

    const [store] = await db.select({ name: schema.stores.name }).from(schema.stores)
      .where(eq(schema.stores.id, warranty.storeId))
      .limit(1);

    return res.status(200).json({
      success: true,
      verified: true,
      warranty: {
        warrantyNumber: warranty.warrantyNumber,
        status: currentStatus,
        warrantyType: warranty.warrantyType,
        startDate: warranty.startDate,
        endDate: warranty.endDate,
        durationDays: warranty.durationDays,
        daysRemaining: Math.max(daysRemaining, 0),
        isActive: currentStatus === "active" && daysRemaining >= 0,
      },
      store: store ? { name: store.name } : null,
    });
  } catch (error) {
    console.error("Warranty verify error:", error);
    return res.status(200).json(INVALID_RESPONSE);
  }
}
