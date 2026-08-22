import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the auth module before importing auditTrail
vi.mock("../auth", () => ({
  logAuditEvent: vi.fn().mockResolvedValue(undefined),
}));

// Mock the trpc module
vi.mock("../trpc", () => ({
  middleware: (fn: any) => fn,
}));

import { logAuditEvent } from "../auth";

describe("Audit Trail Middleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("auditTrail factory", () => {
    it("should create a middleware function", async () => {
      const { auditTrail } = await import("./auditTrail");
      const mw = auditTrail({ resource: "sales", action: "create" });
      expect(typeof mw).toBe("function");
    });

    it("should call next() and return its result", async () => {
      const { auditTrail } = await import("./auditTrail");
      const mw = auditTrail({ resource: "sales", action: "create" });

      const mockNext = vi.fn().mockResolvedValue({ ok: true, data: { id: "sale-1" } });
      const mockCtx = {
        user: { userId: "user-1", storeId: "store-1" },
        req: { ip: "127.0.0.1", headers: { "user-agent": "test" }, socket: { remoteAddress: "127.0.0.1" } },
      };

      const result = await mw({
        ctx: mockCtx,
        next: mockNext,
        rawInput: { customerName: "Test" },
      } as any);

      expect(mockNext).toHaveBeenCalledOnce();
      expect(result).toEqual({ ok: true, data: { id: "sale-1" } });
    });

    it("should call logAuditEvent with correct parameters", async () => {
      const { auditTrail } = await import("./auditTrail");
      const mw = auditTrail({
        resource: "sales",
        action: "create",
        captureInput: true,
      });

      const mockNext = vi.fn().mockResolvedValue({ ok: true, data: { id: "sale-1" } });
      const mockCtx = {
        user: { userId: "user-1", storeId: "store-1" },
        req: { ip: "192.168.1.1", headers: { "user-agent": "Mozilla/5.0" }, socket: { remoteAddress: "192.168.1.1" } },
      };

      await mw({
        ctx: mockCtx,
        next: mockNext,
        rawInput: { customerName: "Ahmad", items: [] },
      } as any);

      // Wait for async fire-and-forget
      await new Promise((r) => setTimeout(r, 10));

      expect(logAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          storeId: "store-1",
          userId: "user-1",
          action: "sales.create",
          resource: "sales",
          ipAddress: "192.168.1.1",
          userAgent: "Mozilla/5.0",
        })
      );
    });

    it("should sanitize sensitive fields from input", async () => {
      const { auditTrail } = await import("./auditTrail");
      const mw = auditTrail({
        resource: "auth",
        action: "update",
        captureInput: true,
      });

      const mockNext = vi.fn().mockResolvedValue({ ok: true, data: {} });
      const mockCtx = {
        user: { userId: "user-1", storeId: "store-1" },
        req: { ip: "127.0.0.1", headers: {}, socket: {} },
      };

      await mw({
        ctx: mockCtx,
        next: mockNext,
        rawInput: { username: "admin", password: "secret123", newPassword: "newsecret" },
      } as any);

      await new Promise((r) => setTimeout(r, 10));

      const call = (logAuditEvent as any).mock.calls[0][0];
      expect(call.details.input.password).toBe("[REDACTED]");
      expect(call.details.input.newPassword).toBe("[REDACTED]");
      expect(call.details.input.username).toBe("admin");
    });

    it("should not break if logAuditEvent fails", async () => {
      (logAuditEvent as any).mockRejectedValueOnce(new Error("DB down"));

      const { auditTrail } = await import("./auditTrail");
      const mw = auditTrail({ resource: "sales", action: "delete" });

      const mockNext = vi.fn().mockResolvedValue({ ok: true, data: {} });
      const mockCtx = {
        user: { userId: "user-1", storeId: "store-1" },
        req: { ip: "127.0.0.1", headers: {}, socket: {} },
      };

      // Should not throw
      const result = await mw({
        ctx: mockCtx,
        next: mockNext,
        rawInput: "sale-id-123",
      } as any);

      expect(result).toEqual({ ok: true, data: {} });
    });

    it("should extract resourceId from string input", async () => {
      const { auditTrail } = await import("./auditTrail");
      const mw = auditTrail({
        resource: "sales",
        action: "delete",
      });

      const mockNext = vi.fn().mockResolvedValue({ ok: true, data: {} });
      const mockCtx = {
        user: { userId: "user-1", storeId: "store-1" },
        req: { ip: "127.0.0.1", headers: {}, socket: {} },
      };

      await mw({
        ctx: mockCtx,
        next: mockNext,
        rawInput: "sale-id-xyz",
      } as any);

      await new Promise((r) => setTimeout(r, 10));

      const call = (logAuditEvent as any).mock.calls[0][0];
      expect(call.resourceId).toBe("sale-id-xyz");
    });

    it("should use custom getResourceId when provided", async () => {
      const { auditTrail } = await import("./auditTrail");
      const mw = auditTrail({
        resource: "saleItems",
        action: "update",
        getResourceId: (input: any) => input?.itemId,
      });

      const mockNext = vi.fn().mockResolvedValue({ ok: true, data: {} });
      const mockCtx = {
        user: { userId: "user-1", storeId: "store-1" },
        req: { ip: "127.0.0.1", headers: {}, socket: {} },
      };

      await mw({
        ctx: mockCtx,
        next: mockNext,
        rawInput: { saleId: "sale-1", itemId: "item-42" },
      } as any);

      await new Promise((r) => setTimeout(r, 10));

      const call = (logAuditEvent as any).mock.calls[0][0];
      expect(call.resourceId).toBe("item-42");
    });
  });
});
