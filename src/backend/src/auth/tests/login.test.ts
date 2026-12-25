import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeJwt, makeJwtCookie } from "../../lib/cookies.js";
import {
  getPasskey,
  getUserWithPasskeys,
  updatePasskeyCounter,
} from "../../lib/db.js";
import { kv } from "../../lib/kv.js";
import { options, verify } from "../login.js";

// Mock dependencies
vi.mock("../../lib/db.js");
vi.mock("../../lib/kv.js");
vi.mock("../../lib/cookies.js");
vi.mock("@simplewebauthn/server");

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_CHALLENGE_ID = "123e4567-e89b-12d3-a456-426614174000";

describe("login.options", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should generate discoverable options when body is empty", async () => {
    vi.mocked(generateAuthenticationOptions).mockResolvedValue({
      challenge: "discoverable-challenge",
      rpId: "localhost",
      userVerification: "preferred",
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
    } as any);

    const event = {} as APIGatewayProxyEventV2;

    const result = (await options(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body || "{}");
    expect(body.challenge).toBe("discoverable-challenge");
    expect(body.challengeId).toMatch(UUID_REGEX);
    expect(body.allowCredentials).toBeUndefined();
    expect(getUserWithPasskeys).not.toHaveBeenCalled();

    const genArgs = vi.mocked(generateAuthenticationOptions).mock.calls[0]?.[0];
    expect(genArgs?.allowCredentials).toBeUndefined();
    expect(genArgs?.userVerification).toBe("preferred");

    expect(kv.set).toHaveBeenCalledWith(
      `LOGIN_CHALLENGE#${body.challengeId}`,
      { challenge: "discoverable-challenge" },
      300,
    );
  });

  it("should generate discoverable options when body is {}", async () => {
    vi.mocked(generateAuthenticationOptions).mockResolvedValue({
      challenge: "discoverable-challenge-2",
      rpId: "localhost",
      userVerification: "preferred",
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
    } as any);

    const event = {
      body: JSON.stringify({}),
    } as APIGatewayProxyEventV2;

    const result = (await options(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body || "{}");
    expect(body.challenge).toBe("discoverable-challenge-2");
    expect(body.challengeId).toMatch(UUID_REGEX);
    expect(getUserWithPasskeys).not.toHaveBeenCalled();
    expect(kv.set).toHaveBeenCalledWith(
      `LOGIN_CHALLENGE#${body.challengeId}`,
      { challenge: "discoverable-challenge-2" },
      300,
    );
  });

  it("should return 400 for malformed JSON body", async () => {
    const event = {
      body: "{bad-json",
    } as APIGatewayProxyEventV2;

    const result = (await options(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe("invalid JSON body");
  });

  it("should return 400 for non-object JSON body", async () => {
    const event = {
      body: JSON.stringify(["not", "an", "object"]),
    } as APIGatewayProxyEventV2;

    const result = (await options(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe("invalid JSON body");
  });

  it.each([
    "",
    123,
    null,
  ])("should return 400 for invalid legacy username %p", async (invalidUsername) => {
    const event = {
      body: JSON.stringify({ username: invalidUsername }),
    } as APIGatewayProxyEventV2;

    const result = (await options(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe(
      "username must be a non-empty string",
    );
    expect(getUserWithPasskeys).not.toHaveBeenCalled();
  });

  it("should return 404 if legacy username user is not found", async () => {
    vi.mocked(getUserWithPasskeys).mockResolvedValue(null);

    const event = {
      body: JSON.stringify({ username: "nonexistent" }),
    } as APIGatewayProxyEventV2;

    const result = (await options(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(404);
    expect(JSON.parse(result.body || "{}").error).toBe("user not found");
  });

  it("should return 200 and save legacy challenge for username payload", async () => {
    vi.mocked(getUserWithPasskeys).mockResolvedValue({
      id: "user-123",
      email: "test@example.com",
      passkeys: [{ id: "cred-1" }],
    });
    vi.mocked(generateAuthenticationOptions).mockResolvedValue({
      challenge: "mock-challenge",
      allowCredentials: [{ id: "cred-1", type: "public-key" }],
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
    } as any);

    const event = {
      body: JSON.stringify({ username: "testuser" }),
    } as APIGatewayProxyEventV2;

    const result = (await options(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body || "{}");
    expect(body.challenge).toBe("mock-challenge");
    expect(body.challengeId).toBeUndefined();
    expect(body.allowCredentials).toEqual([
      { id: "cred-1", type: "public-key" },
    ]);

    expect(kv.set).toHaveBeenCalledWith(
      "AUTH_CHALLENGE#testuser",
      {
        challenge: "mock-challenge",
        userId: "user-123",
      },
      300,
    );
  });

  it("should return 500 when KV fails", async () => {
    vi.mocked(generateAuthenticationOptions).mockResolvedValue({
      challenge: "chall",
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
    } as any);
    vi.mocked(kv.set).mockRejectedValueOnce(new Error("DynamoDB down"));

    const event = {
      body: JSON.stringify({}),
    } as APIGatewayProxyEventV2;

    const result = (await options(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body || "{}").error).toBe("internal server error");
  });
});

describe("login.verify", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should return 400 for malformed JSON body", async () => {
    const event = {
      body: "{bad-json",
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe("invalid JSON body");
  });

  it("should return 400 when both challengeId and username are provided", async () => {
    const event = {
      body: JSON.stringify({
        challengeId: VALID_CHALLENGE_ID,
        username: "testuser",
        response: { id: "cred-1" },
      }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe(
      "provide either challengeId or username, not both",
    );
    expect(kv.consume).not.toHaveBeenCalled();
  });

  it("should return 400 when neither challengeId nor username is provided", async () => {
    const event = {
      body: JSON.stringify({ response: { id: "cred-1" } }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe(
      "challengeId and response are required",
    );
  });

  it.each([
    undefined,
    null,
    "not-an-object",
    {},
    { id: "" },
    { id: 123 },
  ])("should return 400 for invalid response %p", async (invalidResponse) => {
    const event = {
      body: JSON.stringify({
        challengeId: VALID_CHALLENGE_ID,
        response: invalidResponse,
      }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe(
      "challengeId and response are required",
    );
    expect(kv.consume).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "not-a-uuid",
    123,
    null,
  ])("should return 400 for malformed challengeId %p without calling kv.consume", async (badId) => {
    const event = {
      body: JSON.stringify({
        challengeId: badId,
        response: { id: "cred-1" },
      }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe("invalid challengeId");
    expect(kv.consume).not.toHaveBeenCalled();
  });

  it("should return 400 when discoverable challenge is missing, expired, or already consumed", async () => {
    vi.mocked(kv.consume).mockResolvedValue(null);

    const event = {
      body: JSON.stringify({
        challengeId: VALID_CHALLENGE_ID,
        response: { id: "cred-1" },
      }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe(
      "challenge not found or expired",
    );
    expect(kv.consume).toHaveBeenCalledWith(
      `LOGIN_CHALLENGE#${VALID_CHALLENGE_ID}`,
    );
    expect(getPasskey).not.toHaveBeenCalled();
    expect(verifyAuthenticationResponse).not.toHaveBeenCalled();
  });

  it("should return 400 when discoverable passkey credential is unknown", async () => {
    vi.mocked(kv.consume).mockResolvedValue({ challenge: "chall" });
    vi.mocked(getPasskey).mockResolvedValue(null);

    const event = {
      body: JSON.stringify({
        challengeId: VALID_CHALLENGE_ID,
        response: { id: "unknown-cred" },
      }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe("invalid credential");
    expect(verifyAuthenticationResponse).not.toHaveBeenCalled();
  });

  it("should return 200 and set cookie on discoverable passkey success", async () => {
    vi.mocked(kv.consume).mockResolvedValue({ challenge: "chall" });
    vi.mocked(getPasskey).mockResolvedValue({
      id: "cred-1",
      user_id: "user-42",
      public_key: Buffer.from("pubkey"),
      counter: 0,
    });
    vi.mocked(verifyAuthenticationResponse).mockResolvedValue({
      verified: true,
      authenticationInfo: { newCounter: 0 },
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
    } as any);
    vi.mocked(makeJwt).mockReturnValue("mock-jwt");
    vi.mocked(makeJwtCookie).mockReturnValue("session=mock-jwt; Path=/");

    const event = {
      body: JSON.stringify({
        challengeId: VALID_CHALLENGE_ID,
        response: {
          id: "cred-1",
          response: { userHandle: "legacy-random-handle" },
        },
      }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body || "{}")).toEqual({ success: true });
    expect(result.cookies?.[0]).toBe("session=mock-jwt; Path=/");
    expect(kv.consume).toHaveBeenCalledWith(
      `LOGIN_CHALLENGE#${VALID_CHALLENGE_ID}`,
    );
    expect(getPasskey).toHaveBeenCalledWith("cred-1");
    expect(makeJwt).toHaveBeenCalledWith("user-42");
    expect(updatePasskeyCounter).toHaveBeenCalledWith("cred-1", 0);
  });

  it("should return 400 when verifyAuthenticationResponse returns verified false", async () => {
    vi.mocked(kv.consume).mockResolvedValue({ challenge: "chall" });
    vi.mocked(getPasskey).mockResolvedValue({
      id: "cred-1",
      user_id: "user-42",
      public_key: Buffer.from("pubkey"),
      counter: 5,
    });
    vi.mocked(verifyAuthenticationResponse).mockResolvedValue({
      verified: false,
      authenticationInfo: { newCounter: 5 },
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
    } as any);

    const event = {
      body: JSON.stringify({
        challengeId: VALID_CHALLENGE_ID,
        response: { id: "cred-1" },
      }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe("verification failed");
    expect(updatePasskeyCounter).not.toHaveBeenCalled();
    expect(result.cookies).toBeUndefined();
  });

  it("should return 400 when verifyAuthenticationResponse throws", async () => {
    vi.mocked(kv.consume).mockResolvedValue({ challenge: "chall" });
    vi.mocked(getPasskey).mockResolvedValue({
      id: "cred-1",
      user_id: "user-42",
      public_key: Buffer.from("pubkey"),
      counter: 5,
    });
    vi.mocked(verifyAuthenticationResponse).mockRejectedValueOnce(
      new Error("Unexpected authentication response origin"),
    );

    const event = {
      body: JSON.stringify({
        challengeId: VALID_CHALLENGE_ID,
        response: { id: "cred-1" },
      }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe("verification failed");
    expect(updatePasskeyCounter).not.toHaveBeenCalled();
    expect(result.cookies).toBeUndefined();
  });

  it("should return 400 on legacy username user mismatch", async () => {
    vi.mocked(kv.consume).mockResolvedValue({
      challenge: "chall",
      userId: "user-1",
    });
    vi.mocked(getPasskey).mockResolvedValue({
      id: "cred-1",
      user_id: "user-other",
      public_key: Buffer.from("pubkey"),
      counter: 10,
    });

    const event = {
      body: JSON.stringify({
        username: "testuser",
        response: { id: "cred-1" },
      }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body || "{}").error).toBe("invalid credential");
    expect(kv.consume).toHaveBeenCalledWith("AUTH_CHALLENGE#testuser");
    expect(verifyAuthenticationResponse).not.toHaveBeenCalled();
  });

  it("should return 200 and set cookie on legacy username success", async () => {
    vi.mocked(kv.consume).mockResolvedValue({
      challenge: "chall",
      userId: "user-1",
    });
    vi.mocked(getPasskey).mockResolvedValue({
      id: "cred-1",
      user_id: "user-1",
      public_key: Buffer.from("pubkey"),
      counter: 10,
    });
    vi.mocked(verifyAuthenticationResponse).mockResolvedValue({
      verified: true,
      authenticationInfo: { newCounter: 11 },
      // biome-ignore lint/suspicious/noExplicitAny: mocked types are complex to define manually
    } as any);
    vi.mocked(makeJwt).mockReturnValue("mock-jwt");
    vi.mocked(makeJwtCookie).mockReturnValue("session=mock-jwt; Path=/");

    const event = {
      body: JSON.stringify({
        username: "testuser",
        response: { id: "cred-1" },
      }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(200);
    expect(result.cookies?.[0]).toBe("session=mock-jwt; Path=/");
    expect(updatePasskeyCounter).toHaveBeenCalledWith("cred-1", 11);
    expect(kv.consume).toHaveBeenCalledWith("AUTH_CHALLENGE#testuser");
    expect(makeJwt).toHaveBeenCalledWith("user-1");
  });

  it("should return 500 when database lookup throws", async () => {
    vi.mocked(kv.consume).mockResolvedValue({ challenge: "chall" });
    vi.mocked(getPasskey).mockRejectedValueOnce(new Error("DB down"));

    const event = {
      body: JSON.stringify({
        challengeId: VALID_CHALLENGE_ID,
        response: { id: "cred-1" },
      }),
    } as APIGatewayProxyEventV2;

    const result = (await verify(event)) as APIGatewayProxyStructuredResultV2;

    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body || "{}").error).toBe("internal server error");
  });
});
