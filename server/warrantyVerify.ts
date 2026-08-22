/**
 * Public Warranty Verification Endpoint
 * Allows customers to verify warranty status by scanning QR code
 * No authentication required - this is a public endpoint
 */
import { Request, Response } from "express";
import { db } from "./db";
import * as schema from "../drizzle/schema";
import { eq } from "drizzle-orm";

export async function warrantyVerifyHandler(req: Request, res: Response) {
  try {
    const { warrantyNumber } = req.params;

    if (!warrantyNumber) {
      return res.status(400).json({ success: false, error: "رقم الضمان مطلوب" });
    }

    // Find warranty by warranty number
    const [warranty] = await db.select().from(schema.warranties)
      .where(eq(schema.warranties.warrantyNumber, warrantyNumber));

    if (!warranty) {
      return res.status(404).json({
        success: false,
        error: "الضمان غير موجود",
        verified: false,
      });
    }

    // Calculate days remaining
    const endDate = new Date(warranty.endDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    endDate.setHours(0, 0, 0, 0);
    const daysRemaining = Math.ceil((endDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    // Determine actual status
    let currentStatus = warranty.status;
    if (currentStatus === "active" && daysRemaining < 0) {
      currentStatus = "expired";
    }

    // Get store info
    const [store] = await db.select({
      name: schema.stores.name,
      phone: schema.stores.phone,
      address: schema.stores.address,
    }).from(schema.stores)
      .where(eq(schema.stores.id, warranty.storeId));

    // Return public-safe warranty info (no sensitive data)
    return res.json({
      success: true,
      verified: true,
      warranty: {
        warrantyNumber: warranty.warrantyNumber,
        status: currentStatus,
        deviceName: warranty.deviceName,
        deviceModel: warranty.deviceModel || null,
        deviceColor: warranty.deviceColor || null,
        warrantyType: warranty.warrantyType,
        startDate: warranty.startDate,
        endDate: warranty.endDate,
        durationDays: warranty.durationDays,
        daysRemaining: Math.max(daysRemaining, 0),
        isActive: currentStatus === "active" && daysRemaining > 0,
        conditions: warranty.conditions || null,
        exclusions: warranty.exclusions || null,
      },
      store: store ? {
        name: store.name,
        phone: store.phone || null,
        address: store.address || null,
      } : null,
    });
  } catch (error) {
    console.error("Warranty verify error:", error);
    return res.status(500).json({ success: false, error: "حدث خطأ في التحقق" });
  }
}
