import { describe, expect, it } from "vitest";
import {
  buildPublicMaintenanceTimeline,
  buildPublicMaintenanceView,
  createTrackingToken,
  isTrackingSessionUsable,
  maskPhone,
  normalizePhoneSuffix,
  trackingSessionExpiry,
  trackingTokenHash,
} from "./maintenanceTracking";

describe("maintenance public tracking security", () => {
  it("normalizes only the final four phone digits and masks the rest", () => {
    expect(normalizePhoneSuffix("+964 770 123 4567")).toBe("4567");
    expect(maskPhone("07701234567")).toBe("••••••4567");
  });

  it("creates opaque tokens and stores only deterministic hashes", () => {
    const token = createTrackingToken();
    expect(token.length).toBeGreaterThan(32);
    expect(trackingTokenHash(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(trackingTokenHash(token)).not.toContain(token);
  });

  it("expires sessions after the short validity window and honors revocation", () => {
    const now = new Date("2026-09-07T12:00:00.000Z");
    const expiresAt = trackingSessionExpiry(now);
    expect(isTrackingSessionUsable({ expiresAt }, new Date("2026-09-07T12:14:59.000Z"))).toBe(true);
    expect(isTrackingSessionUsable({ expiresAt }, expiresAt)).toBe(false);
    expect(isTrackingSessionUsable({ expiresAt, revokedAt: now }, now)).toBe(false);
  });

  it("publishes only allowlisted lifecycle events without reasons or metadata", () => {
    const timeline = buildPublicMaintenanceTimeline([
      { eventType: "received", createdAt: new Date("2026-09-07T09:00:00.000Z") },
      { eventType: "diagnosis_recorded", createdAt: new Date("2026-09-07T10:00:00.000Z") },
      { eventType: "technician_assigned", createdAt: new Date("2026-09-07T11:00:00.000Z") },
    ]);
    expect(timeline).toHaveLength(2);
    expect(timeline[0]?.label).toBe("تم استلام طلب الصيانة");
    expect(JSON.stringify(timeline)).not.toContain("technician");
  });

  it("returns a deliberately limited public projection", () => {
    const view = buildPublicMaintenanceView({
      repair: { id: "repair-1", deviceModel: "iPhone", status: "awaiting_approval", expectedCompletionDate: "2026-09-10" },
      estimate: { id: "est-1", version: 2, status: "sent", totalAmount: 120000, validUntil: "2026-09-09", expectedDurationDays: 2, scopeSummary: "تبديل شاشة" },
      events: [],
    });
    expect(view.statusLabel).toBe("بانتظار موافقتك على العرض");
    expect(view.estimate?.totalAmount).toBe(120000);
    expect(view).not.toHaveProperty("customerPhone");
    expect(view).not.toHaveProperty("deviceImei");
    expect(view).not.toHaveProperty("partsCost");
    expect(view).not.toHaveProperty("technicianName");
  });
});
