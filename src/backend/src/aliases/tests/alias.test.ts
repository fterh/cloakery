import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getVerifiedUserId } from "../../lib/cookies.js";
import {
  createAlias,
  deleteAlias,
  deleteExpiredAliasesByUserId,
  getAliasesByUserId,
  updateAlias,
} from "../../lib/db.js";
import { del, get, isValidAlias, patch, post } from "../index.js";

// Mock dependencies
vi.mock("../../lib/db.js");
vi.mock("../../lib/cookies.js");

describe("Alias Validation", () => {
  it("should pass for valid aliases", () => {
    expect(isValidAlias("hello")).toBe(true);
    expect(isValidAlias("hello-world")).toBe(true);
    expect(isValidAlias("hello_world")).toBe(true);
    expect(isValidAlias("a")).toBe(true);
    expect(isValidAlias("a-b_c")).toBe(true);
    expect(isValidAlias("123")).toBe(true);
    expect(isValidAlias("a".repeat(64))).toBe(true);
  });

  it("should fail for uppercase characters", () => {
    expect(isValidAlias("HELLO")).toBe(false);
    expect(isValidAlias("Hello")).toBe(false);
  });

  it("should fail for invalid characters", () => {
    expect(isValidAlias("hello.world")).toBe(false);
    expect(isValidAlias("hello world")).toBe(false);
    expect(isValidAlias("hello@world")).toBe(false);
  });

  it("should fail for leading or trailing symbols", () => {
    expect(isValidAlias("-hello")).toBe(false);
    expect(isValidAlias("_hello")).toBe(false);
    expect(isValidAlias("hello-")).toBe(false);
    expect(isValidAlias("hello_")).toBe(false);
  });

  it("should fail for consecutive symbols", () => {
    expect(isValidAlias("hello--world")).toBe(false);
    expect(isValidAlias("hello__world")).toBe(false);
    expect(isValidAlias("hello-_world")).toBe(false);
  });

  it("should fail for invalid lengths", () => {
    expect(isValidAlias("")).toBe(false);
    expect(isValidAlias("a".repeat(65))).toBe(false);
  });
});

describe("Alias Handlers", () => {
  const mockUserId = "user-123";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("GET /aliases", () => {
    it("should return 401 if unauthorized", async () => {
      const event = { cookies: [] } as unknown as APIGatewayProxyEventV2;

      const result = (await get(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(401);
      expect(JSON.parse(result.body || "{}").error).toBe("Unauthorized");
    });

    it("should lazy-delete expired aliases and return 200 and list of aliases", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);
      const mockAliases = [
        { id: "alias-1", alias: "shopping", description: "for shopping" },
      ];
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
      vi.mocked(deleteExpiredAliasesByUserId).mockResolvedValue([] as any);
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
      vi.mocked(getAliasesByUserId).mockResolvedValue(mockAliases as any);

      const event = {
        cookies: ["session=valid"],
      } as unknown as APIGatewayProxyEventV2;

      const result = (await get(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body || "[]")).toEqual(mockAliases);
      expect(deleteExpiredAliasesByUserId).toHaveBeenCalledWith(mockUserId);
      expect(getAliasesByUserId).toHaveBeenCalledWith(mockUserId);
      const deleteOrder = vi.mocked(deleteExpiredAliasesByUserId).mock
        .invocationCallOrder[0];
      const getOrder =
        vi.mocked(getAliasesByUserId).mock.invocationCallOrder[0];
      expect(deleteOrder).toBeDefined();
      expect(getOrder).toBeDefined();
      expect(Number(deleteOrder)).toBeLessThan(Number(getOrder));
    });

    it("should still return 200 with aliases if lazy deletion throws", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      vi.mocked(deleteExpiredAliasesByUserId).mockRejectedValue(
        new Error("DB timeout"),
      );
      const mockAliases = [
        { id: "alias-1", alias: "shopping", description: "for shopping" },
      ];
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
      vi.mocked(getAliasesByUserId).mockResolvedValue(mockAliases as any);

      const event = {
        cookies: ["session=valid"],
      } as unknown as APIGatewayProxyEventV2;

      const result = (await get(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body || "[]")).toEqual(mockAliases);
      expect(consoleErrorSpy).toHaveBeenCalled();
      expect(getAliasesByUserId).toHaveBeenCalledWith(mockUserId);
    });
  });

  describe("POST /aliases", () => {
    it("should return 201 on successful creation without expiration (expiresAt: null)", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
      vi.mocked(deleteExpiredAliasesByUserId).mockResolvedValue([] as any);
      vi.mocked(createAlias).mockResolvedValue(
        "12345678-1234-1234-1234-123456789012",
      );

      const event = {
        cookies: ["session=valid"],
        body: JSON.stringify({
          alias: "shopping",
          description: "test desc",
          expiresAt: null,
        }),
      } as unknown as APIGatewayProxyEventV2;

      const result = (await post(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(201);
      expect(JSON.parse(result.body || "{}")).toEqual({
        id: "12345678-1234-1234-1234-123456789012",
        alias: "shopping",
        description: "test desc",
        expires_at: null,
      });
      expect(deleteExpiredAliasesByUserId).toHaveBeenCalledWith(mockUserId);
      expect(createAlias).toHaveBeenCalledWith({
        userId: mockUserId,
        alias: "shopping",
        description: "test desc",
        expiresAt: null,
      });
    });

    it("should lazy-delete expired aliases and return 201 with UTC expires_at for future offset timestamp", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
      vi.mocked(deleteExpiredAliasesByUserId).mockResolvedValue([] as any);
      vi.mocked(createAlias).mockResolvedValue(
        "12345678-1234-1234-1234-123456789012",
      );

      const event = {
        cookies: ["session=valid"],
        body: JSON.stringify({
          alias: "promo",
          description: "expiring",
          expiresAt: "2026-12-20T23:59:00+08:00",
        }),
      } as unknown as APIGatewayProxyEventV2;

      const result = (await post(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(201);
      expect(JSON.parse(result.body || "{}")).toEqual({
        id: "12345678-1234-1234-1234-123456789012",
        alias: "promo",
        description: "expiring",
        expires_at: "2026-12-20T15:59:00.000Z",
      });
      expect(deleteExpiredAliasesByUserId).toHaveBeenCalledWith(mockUserId);
      const deleteOrder = vi.mocked(deleteExpiredAliasesByUserId).mock
        .invocationCallOrder[0];
      const createOrder = vi.mocked(createAlias).mock.invocationCallOrder[0];
      expect(deleteOrder).toBeDefined();
      expect(createOrder).toBeDefined();
      expect(Number(deleteOrder)).toBeLessThan(Number(createOrder));
      expect(createAlias).toHaveBeenCalledWith({
        userId: mockUserId,
        alias: "promo",
        description: "expiring",
        expiresAt: new Date("2026-12-20T15:59:00.000Z"),
      });
    });

    it("should return 400 when expiresAt is omitted (undefined)", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);

      const event = {
        cookies: ["session=valid"],
        body: JSON.stringify({ alias: "shopping", description: "test desc" }),
      } as unknown as APIGatewayProxyEventV2;

      const result = (await post(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body || "{}").error).toBe(
        "expiresAt is required (use null for no expiration)",
      );
      expect(deleteExpiredAliasesByUserId).not.toHaveBeenCalled();
      expect(createAlias).not.toHaveBeenCalled();
    });

    it("should return 400 for empty string, past, timezone-naive, or invalid expiresAt", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);

      for (const badValue of [
        "",
        "2026-12-13T05:00:00Z",
        "2026-12-20T23:59:00",
        "not-a-date",
      ]) {
        const event = {
          cookies: ["session=valid"],
          body: JSON.stringify({ alias: "shopping", expiresAt: badValue }),
        } as unknown as APIGatewayProxyEventV2;

        const result = (await post(event)) as APIGatewayProxyStructuredResultV2;
        expect(result.statusCode).toBe(400);
      }

      expect(deleteExpiredAliasesByUserId).not.toHaveBeenCalled();
      expect(createAlias).not.toHaveBeenCalled();
    });

    it("should return 400 if alias is not a string", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);

      const event = {
        cookies: ["session=valid"],
        body: JSON.stringify({ alias: 123, expiresAt: null }),
      } as unknown as APIGatewayProxyEventV2;

      const result = (await post(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body || "{}").error).toBe(
        "Invalid alias format",
      );
    });

    it("should return 409 if alias already exists", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
      vi.mocked(deleteExpiredAliasesByUserId).mockResolvedValue([] as any);
      const conflictError = new Error("Conflict");
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
      (conflictError as any).code = "23505";
      vi.mocked(createAlias).mockRejectedValue(conflictError);

      const event = {
        cookies: ["session=valid"],
        body: JSON.stringify({ alias: "duplicate", expiresAt: null }),
      } as unknown as APIGatewayProxyEventV2;

      const result = (await post(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(409);
    });
  });

  describe("PATCH /aliases/{id}", () => {
    it("should return 200 and leave expiresAt undefined when omitted", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);
      vi.mocked(updateAlias).mockResolvedValue([{ numUpdatedRows: 1n }]);

      const event = {
        cookies: ["session=valid"],
        pathParameters: { id: "alias-1" },
        body: JSON.stringify({ isActive: false }),
      } as unknown as APIGatewayProxyEventV2;

      const result = (await patch(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body || "{}").success).toBe(true);
      expect(updateAlias).toHaveBeenCalledWith({
        aliasId: "alias-1",
        userId: mockUserId,
        isActive: false,
        description: undefined,
      });
    });

    it("should update expiresAt when given a future ISO timestamp", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);
      vi.mocked(updateAlias).mockResolvedValue([{ numUpdatedRows: 1n }]);

      const event = {
        cookies: ["session=valid"],
        pathParameters: { id: "alias-1" },
        body: JSON.stringify({ expiresAt: "2026-12-25T15:59:00.000Z" }),
      } as unknown as APIGatewayProxyEventV2;

      const result = (await patch(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(200);
      expect(updateAlias).toHaveBeenCalledWith({
        aliasId: "alias-1",
        userId: mockUserId,
        isActive: undefined,
        description: undefined,
        expiresAt: new Date("2026-12-25T15:59:00.000Z"),
      });
    });

    it("should clear expiresAt when given null", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);
      vi.mocked(updateAlias).mockResolvedValue([{ numUpdatedRows: 1n }]);

      const event = {
        cookies: ["session=valid"],
        pathParameters: { id: "alias-1" },
        body: JSON.stringify({ expiresAt: null }),
      } as unknown as APIGatewayProxyEventV2;

      const result = (await patch(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(200);
      expect(updateAlias).toHaveBeenCalledWith({
        aliasId: "alias-1",
        userId: mockUserId,
        isActive: undefined,
        description: undefined,
        expiresAt: null,
      });
    });

    it("should return 400 for empty string, past, or invalid expiresAt", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);

      for (const badValue of [
        "",
        "2026-12-13T05:00:00Z",
        "2026-12-20T23:59:00",
        "bad",
      ]) {
        const event = {
          cookies: ["session=valid"],
          pathParameters: { id: "alias-1" },
          body: JSON.stringify({ expiresAt: badValue }),
        } as unknown as APIGatewayProxyEventV2;

        const result = (await patch(
          event,
        )) as APIGatewayProxyStructuredResultV2;
        expect(result.statusCode).toBe(400);
      }

      expect(updateAlias).not.toHaveBeenCalled();
    });

    it("should return 400 when no updatable fields are provided", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);

      const event = {
        cookies: ["session=valid"],
        pathParameters: { id: "alias-1" },
        body: JSON.stringify({}),
      } as unknown as APIGatewayProxyEventV2;

      const result = (await patch(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body || "{}").error).toBe("No fields to update");
      expect(updateAlias).not.toHaveBeenCalled();
    });

    it("should return 404 if alias not found or already expired", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);
      vi.mocked(updateAlias).mockResolvedValue([{ numUpdatedRows: 0n }]);

      const event = {
        cookies: ["session=valid"],
        pathParameters: { id: "non-existent" },
        body: JSON.stringify({ isActive: false }),
      } as unknown as APIGatewayProxyEventV2;

      const result = (await patch(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(404);
    });
  });

  describe("DELETE /aliases/{id}", () => {
    it("should return 204 on successful deletion", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);
      vi.mocked(deleteAlias).mockResolvedValue([{ numDeletedRows: 1n }]);

      const event = {
        cookies: ["session=valid"],
        pathParameters: { id: "alias-1" },
      } as unknown as APIGatewayProxyEventV2;

      const result = (await del(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(204);
    });

    it("should return 404 if alias not found", async () => {
      vi.mocked(getVerifiedUserId).mockReturnValue(mockUserId);
      vi.mocked(deleteAlias).mockResolvedValue([{ numDeletedRows: 0n }]);

      const event = {
        cookies: ["session=valid"],
        pathParameters: { id: "non-existent" },
      } as unknown as APIGatewayProxyEventV2;

      const result = (await del(event)) as APIGatewayProxyStructuredResultV2;

      expect(result.statusCode).toBe(404);
    });
  });
});
