import { randomUUID } from "node:crypto";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from "aws-lambda";
import { makeJwt, makeJwtCookie } from "../lib/cookies.js";
import {
  getPasskey,
  getUserWithPasskeys,
  updatePasskeyCounter,
} from "../lib/db.js";
import { kv } from "../lib/kv.js";

const AUTH_CHALLENGE_TTL = 300;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RP_ID = process.env.RP_ID;

if (!RP_ID) {
  throw new Error("Missing RP_ID environment variable");
}

const ORIGIN = process.env.IS_OFFLINE
  ? "http://localhost:5173" // Default Vite port
  : `https://${RP_ID}`;

const parseJsonBody = (
  rawBody?: string,
): { ok: true; data: Record<string, unknown> } | { ok: false } => {
  if (!rawBody) {
    return { ok: true, data: {} };
  }
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return { ok: false };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
};

export const options = async (
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> => {
  try {
    const parsedBody = parseJsonBody(event.body);
    if (!parsedBody.ok) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: "invalid JSON body" }),
      };
    }

    const { username } = parsedBody.data;

    if (username === undefined) {
      const authOptions = await generateAuthenticationOptions({
        rpID: RP_ID,
        userVerification: "preferred",
      });

      const challengeId = randomUUID();
      await kv.set(
        `LOGIN_CHALLENGE#${challengeId}`,
        {
          challenge: authOptions.challenge,
        },
        AUTH_CHALLENGE_TTL,
      );

      return {
        statusCode: 200,
        body: JSON.stringify({ ...authOptions, challengeId }),
      };
    }

    if (typeof username !== "string" || username.length === 0) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: "username must be a non-empty string" }),
      };
    }

    const user = await getUserWithPasskeys(username);
    if (!user || user.passkeys.length === 0) {
      return {
        statusCode: 404,
        body: JSON.stringify({ error: "user not found" }),
      };
    }

    const authOptions = await generateAuthenticationOptions({
      rpID: RP_ID,
      allowCredentials: user.passkeys.map((pk) => ({
        id: pk.id, // String (base64url)
        type: "public-key",
      })),
      userVerification: "preferred",
    });

    await kv.set(
      `AUTH_CHALLENGE#${username}`,
      {
        challenge: authOptions.challenge,
        userId: user.id,
      },
      AUTH_CHALLENGE_TTL,
    );

    return {
      statusCode: 200,
      body: JSON.stringify(authOptions),
    };
  } catch (error) {
    console.error("Error generating login options:", error);
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "internal server error" }),
    };
  }
};

export const verify = async (
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> => {
  try {
    const parsedBody = parseJsonBody(event.body);
    if (!parsedBody.ok) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: "invalid JSON body" }),
      };
    }

    const { challengeId, username, response } = parsedBody.data;

    if (challengeId !== undefined && username !== undefined) {
      return {
        statusCode: 400,
        body: JSON.stringify({
          error: "provide either challengeId or username, not both",
        }),
      };
    }

    const isValidResponse =
      typeof response === "object" &&
      response !== null &&
      !Array.isArray(response) &&
      typeof (response as { id?: unknown }).id === "string" &&
      (response as { id: string }).id.length > 0;

    if (
      (challengeId === undefined && username === undefined) ||
      !isValidResponse
    ) {
      return {
        statusCode: 400,
        body: JSON.stringify({
          error: "challengeId and response are required",
        }),
      };
    }

    const credentialId = (response as { id: string }).id;
    let expectedChallenge: string;
    let authenticatedUserId: string;
    let passkey: Awaited<ReturnType<typeof getPasskey>>;

    if (challengeId !== undefined) {
      if (typeof challengeId !== "string" || !UUID_REGEX.test(challengeId)) {
        return {
          statusCode: 400,
          body: JSON.stringify({ error: "invalid challengeId" }),
        };
      }

      const stored = await kv.consume<{ challenge: string }>(
        `LOGIN_CHALLENGE#${challengeId}`,
      );

      if (!stored) {
        return {
          statusCode: 400,
          body: JSON.stringify({ error: "challenge not found or expired" }),
        };
      }

      passkey = await getPasskey(credentialId);
      if (!passkey) {
        return {
          statusCode: 400,
          body: JSON.stringify({ error: "invalid credential" }),
        };
      }

      expectedChallenge = stored.challenge;
      authenticatedUserId = passkey.user_id;
    } else {
      if (typeof username !== "string" || username.length === 0) {
        return {
          statusCode: 400,
          body: JSON.stringify({
            error: "username must be a non-empty string",
          }),
        };
      }

      const stored = await kv.consume<{ challenge: string; userId: string }>(
        `AUTH_CHALLENGE#${username}`,
      );

      if (!stored) {
        return {
          statusCode: 400,
          body: JSON.stringify({ error: "challenge not found or expired" }),
        };
      }

      passkey = await getPasskey(credentialId);
      if (!passkey || passkey.user_id !== stored.userId) {
        return {
          statusCode: 400,
          body: JSON.stringify({ error: "invalid credential" }),
        };
      }

      expectedChallenge = stored.challenge;
      authenticatedUserId = stored.userId;
    }

    let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
    try {
      verification = await verifyAuthenticationResponse({
        response: response as Parameters<
          typeof verifyAuthenticationResponse
        >[0]["response"],
        expectedChallenge,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        credential: {
          id: passkey.id,
          publicKey: new Uint8Array(passkey.public_key),
          counter: passkey.counter,
        },
      });
    } catch (verifyError) {
      console.error("Authentication verification error:", verifyError);
      return {
        statusCode: 400,
        body: JSON.stringify({ error: "verification failed" }),
      };
    }

    if (verification.verified) {
      await updatePasskeyCounter(
        passkey.id,
        verification.authenticationInfo.newCounter,
      );

      const token = makeJwt(authenticatedUserId);
      const cookie = makeJwtCookie(token);

      return {
        statusCode: 200,
        cookies: [cookie],
        body: JSON.stringify({ success: true }),
      };
    }

    return {
      statusCode: 400,
      body: JSON.stringify({ error: "verification failed" }),
    };
  } catch (error) {
    console.error("Error verifying login:", error);
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "internal server error" }),
    };
  }
};
