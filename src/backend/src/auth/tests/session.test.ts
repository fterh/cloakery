import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getVerifiedUserId } from "../../lib/cookies.js";
import { getUserById } from "../../lib/db.js";
import { me } from "../session.js";

vi.mock("../../lib/cookies.js");
vi.mock("../../lib/db.js");

describe("session.me", () => {
  const originalEmailDomain = process.env.EMAIL_DOMAIN;
  const originalRpId = process.env.RP_ID;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (originalEmailDomain === undefined) {
      delete process.env.EMAIL_DOMAIN;
    } else {
      process.env.EMAIL_DOMAIN = originalEmailDomain;
    }
    if (originalRpId === undefined) {
      delete process.env.RP_ID;
    } else {
      process.env.RP_ID = originalRpId;
    }
  });

  it("returns 401 when unauthorized", async () => {
    vi.mocked(getVerifiedUserId).mockReturnValue(null);

    const event = { cookies: [] } as unknown as APIGatewayProxyEventV2;
    const result = (await me(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(401);
    expect(JSON.parse(result.body || "{}")).toEqual({ error: "Unauthorized" });
  });

  it("returns 404 when user is not found", async () => {
    vi.mocked(getVerifiedUserId).mockReturnValue("user-1");
    vi.mocked(getUserById).mockResolvedValue(null);

    const event = {
      cookies: ["session=valid"],
    } as unknown as APIGatewayProxyEventV2;
    const result = (await me(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(404);
    expect(JSON.parse(result.body || "{}")).toEqual({
      error: "User not found",
    });
  });

  it("returns 200 with emailDomain resolved from EMAIL_DOMAIN", async () => {
    process.env.EMAIL_DOMAIN = "custom.cloakery.io";
    process.env.RP_ID = "dev.cloakery.io";
    vi.mocked(getVerifiedUserId).mockReturnValue("user-1");
    vi.mocked(getUserById).mockResolvedValue({
      id: "user-1",
      username: "alice",
      email: "alice@example.com",
    });

    const event = {
      cookies: ["session=valid"],
    } as unknown as APIGatewayProxyEventV2;
    const result = (await me(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body || "{}")).toEqual({
      id: "user-1",
      username: "alice",
      email: "alice@example.com",
      emailDomain: "custom.cloakery.io",
    });
  });

  it("falls back to RP_ID when EMAIL_DOMAIN is unset", async () => {
    delete process.env.EMAIL_DOMAIN;
    process.env.RP_ID = "dev.cloakery.io";
    vi.mocked(getVerifiedUserId).mockReturnValue("user-1");
    vi.mocked(getUserById).mockResolvedValue({
      id: "user-1",
      username: "alice",
      email: "alice@example.com",
    });

    const event = {
      cookies: ["session=valid"],
    } as unknown as APIGatewayProxyEventV2;
    const result = (await me(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body || "{}")).toEqual({
      id: "user-1",
      username: "alice",
      email: "alice@example.com",
      emailDomain: "dev.cloakery.io",
    });
  });

  it('falls back to "cloakery.io" when RP_ID is "localhost" and EMAIL_DOMAIN is unset', async () => {
    delete process.env.EMAIL_DOMAIN;
    process.env.RP_ID = "localhost";
    vi.mocked(getVerifiedUserId).mockReturnValue("user-1");
    vi.mocked(getUserById).mockResolvedValue({
      id: "user-1",
      username: "alice",
      email: "alice@example.com",
    });

    const event = {
      cookies: ["session=valid"],
    } as unknown as APIGatewayProxyEventV2;
    const result = (await me(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body || "{}")).toEqual({
      id: "user-1",
      username: "alice",
      email: "alice@example.com",
      emailDomain: "cloakery.io",
    });
  });
});
