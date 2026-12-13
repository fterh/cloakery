import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from "aws-lambda";
import { getVerifiedUserId } from "../lib/cookies.js";
import {
  createAlias,
  deleteAlias,
  deleteExpiredAliasesByUserId,
  getAliasesByUserId,
  updateAlias,
} from "../lib/db.js";
import { isValidAlias, parseExpiresAt } from "../lib/validation.js";

export { isValidAlias };

// --- Helpers ---

const withAuth = (
  handler: (
    userId: string,
    event: APIGatewayProxyEventV2,
  ) => Promise<APIGatewayProxyResultV2>,
) => {
  return async (
    event: APIGatewayProxyEventV2,
  ): Promise<APIGatewayProxyResultV2> => {
    const userId = getVerifiedUserId(event.cookies);
    if (!userId) {
      return {
        statusCode: 401,
        body: JSON.stringify({ error: "Unauthorized" }),
      };
    }
    return handler(userId, event);
  };
};

// --- Handlers ---

export const get = withAuth(async (userId) => {
  try {
    await deleteExpiredAliasesByUserId(userId);
  } catch (error) {
    console.error("Failed to lazy-delete expired aliases", {
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  const aliases = await getAliasesByUserId(userId);
  return {
    statusCode: 200,
    body: JSON.stringify(aliases),
  };
});

export const post = withAuth(async (userId, event) => {
  const { alias, description, expiresAt } = JSON.parse(event.body || "{}");

  if (typeof alias !== "string" || !isValidAlias(alias)) {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: "Invalid alias format" }),
    };
  }

  if (expiresAt === undefined) {
    return {
      statusCode: 400,
      body: JSON.stringify({
        error: "expiresAt is required (use null for no expiration)",
      }),
    };
  }

  const parsedExpiresAt = parseExpiresAt(expiresAt);
  if (!parsedExpiresAt.ok) {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: parsedExpiresAt.error }),
    };
  }

  const expiresAtValue = parsedExpiresAt.value ?? null;

  try {
    await deleteExpiredAliasesByUserId(userId);
    const id = await createAlias({
      userId,
      alias,
      description,
      expiresAt: expiresAtValue,
    });
    return {
      statusCode: 201,
      body: JSON.stringify({
        id,
        alias,
        description,
        expires_at: expiresAtValue ? expiresAtValue.toISOString() : null,
      }),
    };
  } catch (error: unknown) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505" // PostgreSQL Unique Violation
    ) {
      return {
        statusCode: 409,
      };
    }
    throw error;
  }
});

export const patch = withAuth(async (userId, event) => {
  const aliasId = event.pathParameters?.id;
  if (!aliasId) {
    return {
      statusCode: 400,
    };
  }

  const { isActive, description, expiresAt } = JSON.parse(event.body || "{}");

  const parsedExpiresAt = parseExpiresAt(expiresAt);
  if (!parsedExpiresAt.ok) {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: parsedExpiresAt.error }),
    };
  }

  if (
    isActive === undefined &&
    description === undefined &&
    parsedExpiresAt.value === undefined
  ) {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: "No fields to update" }),
    };
  }

  const result = await updateAlias({
    aliasId,
    userId,
    isActive,
    description,
    ...(parsedExpiresAt.value !== undefined && {
      expiresAt: parsedExpiresAt.value,
    }),
  });

  if ((result[0]?.numUpdatedRows ?? 0n) === 0n) {
    return {
      statusCode: 404,
    };
  }

  return {
    statusCode: 200,
    body: JSON.stringify({ success: true }),
  };
});

export const del = withAuth(async (userId, event) => {
  const aliasId = event.pathParameters?.id;
  if (!aliasId) {
    return {
      statusCode: 400,
    };
  }

  const result = await deleteAlias({ aliasId, userId });

  if ((result[0]?.numDeletedRows ?? 0n) === 0n) {
    return {
      statusCode: 404,
    };
  }

  return {
    statusCode: 204,
  };
});
