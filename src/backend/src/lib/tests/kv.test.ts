import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sendMock } = vi.hoisted(() => ({
  sendMock: vi.fn(),
}));

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: class {},
}));

vi.mock("@aws-sdk/lib-dynamodb", () => ({
  DynamoDBDocumentClient: {
    from: () => ({ send: sendMock }),
  },
  GetCommand: class {
    input: unknown;
    constructor(input: unknown) {
      this.input = input;
    }
  },
  PutCommand: class {
    input: unknown;
    constructor(input: unknown) {
      this.input = input;
    }
  },
  DeleteCommand: class {
    input: unknown;
    constructor(input: unknown) {
      this.input = input;
    }
  },
}));

import { DeleteCommand, GetCommand } from "@aws-sdk/lib-dynamodb";
import { kv } from "../kv.js";

describe("kv", () => {
  const fixedNowMs = 1_700_000_000_000;
  const fixedNowSec = Math.floor(fixedNowMs / 1000);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(fixedNowMs);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("get", () => {
    it("returns data when item exists without expires_at", async () => {
      sendMock.mockResolvedValueOnce({ Item: { data: { challenge: "abc" } } });

      const result = await kv.get<{ challenge: string }>("pk-1");

      expect(result).toEqual({ challenge: "abc" });
      const cmd = sendMock.mock.calls[0]?.[0];
      expect(cmd).toBeInstanceOf(GetCommand);
      expect(cmd.input).toEqual({
        TableName: "test-table",
        Key: { pk: "pk-1" },
      });
    });

    it("returns data when expires_at is in the future", async () => {
      sendMock.mockResolvedValueOnce({
        Item: { data: { challenge: "abc" }, expires_at: fixedNowSec + 1 },
      });

      const result = await kv.get<{ challenge: string }>("pk-2");

      expect(result).toEqual({ challenge: "abc" });
    });

    it("returns null when item is missing", async () => {
      sendMock.mockResolvedValueOnce({});

      const result = await kv.get("missing");

      expect(result).toBeNull();
    });

    it("returns null when expires_at is in the past", async () => {
      sendMock.mockResolvedValueOnce({
        Item: { data: { challenge: "abc" }, expires_at: fixedNowSec - 1 },
      });

      const result = await kv.get("expired-past");

      expect(result).toBeNull();
    });

    it("returns null when expires_at equals current epoch second", async () => {
      sendMock.mockResolvedValueOnce({
        Item: { data: { challenge: "abc" }, expires_at: fixedNowSec },
      });

      const result = await kv.get("expired-now");

      expect(result).toBeNull();
    });
  });

  describe("consume", () => {
    it("atomically deletes with ALL_OLD and returns unexpired data", async () => {
      sendMock.mockResolvedValueOnce({
        Attributes: {
          data: { challenge: "xyz" },
          expires_at: fixedNowSec + 60,
        },
      });

      const result = await kv.consume<{ challenge: string }>(
        "LOGIN_CHALLENGE#123",
      );

      expect(result).toEqual({ challenge: "xyz" });
      const cmd = sendMock.mock.calls[0]?.[0];
      expect(cmd).toBeInstanceOf(DeleteCommand);
      expect(cmd.input).toEqual({
        TableName: "test-table",
        Key: { pk: "LOGIN_CHALLENGE#123" },
        ReturnValues: "ALL_OLD",
      });
    });

    it("returns data when Attributes has no expires_at", async () => {
      sendMock.mockResolvedValueOnce({
        Attributes: { data: { challenge: "no-ttl" } },
      });

      const result = await kv.consume<{ challenge: string }>("pk-no-ttl");

      expect(result).toEqual({ challenge: "no-ttl" });
    });

    it("returns null when Attributes is undefined (missing or already consumed)", async () => {
      sendMock.mockResolvedValueOnce({});

      const result = await kv.consume("LOGIN_CHALLENGE#gone");

      expect(result).toBeNull();
    });

    it("returns null when Attributes.expires_at is in the past", async () => {
      sendMock.mockResolvedValueOnce({
        Attributes: {
          data: { challenge: "old" },
          expires_at: fixedNowSec - 1,
        },
      });

      const result = await kv.consume("LOGIN_CHALLENGE#expired-past");

      expect(result).toBeNull();
    });

    it("returns null when Attributes.expires_at equals current epoch second", async () => {
      sendMock.mockResolvedValueOnce({
        Attributes: {
          data: { challenge: "boundary" },
          expires_at: fixedNowSec,
        },
      });

      const result = await kv.consume("LOGIN_CHALLENGE#expired-now");

      expect(result).toBeNull();
    });
  });
});
