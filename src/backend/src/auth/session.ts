import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from "aws-lambda";
import { clearSessionCookie, getVerifiedUserId } from "../lib/cookies.js";
import { getUserById } from "../lib/db.js";

export const me = async (
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> => {
  const userId = getVerifiedUserId(event.cookies);

  if (!userId) {
    return {
      statusCode: 401,
      body: JSON.stringify({ error: "Unauthorized" }),
    };
  }

  const user = await getUserById(userId);

  if (!user) {
    return {
      statusCode: 404,
      body: JSON.stringify({ error: "User not found" }),
    };
  }

  const emailDomain =
    process.env.EMAIL_DOMAIN ||
    (process.env.RP_ID && process.env.RP_ID !== "localhost"
      ? process.env.RP_ID
      : "cloakery.io");

  return {
    statusCode: 200,
    body: JSON.stringify({
      id: user.id,
      username: user.username,
      email: user.email,
      emailDomain,
    }),
  };
};

export const logout = async (): Promise<APIGatewayProxyResultV2> => {
  return {
    statusCode: 200,
    cookies: [clearSessionCookie()],
    body: JSON.stringify({ success: true }),
  };
};
