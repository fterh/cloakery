import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
} from "@aws-sdk/lib-dynamodb";

const client = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(client);
const TABLE_NAME = process.env.TABLE_NAME_LOCAL_DEV || process.env.TABLE_NAME;

if (!TABLE_NAME) {
  throw new Error("TABLE_NAME environment variable is not set");
}

const isExpired = (expiresAt: unknown): boolean =>
  typeof expiresAt === "number" && expiresAt <= Math.floor(Date.now() / 1000);

export const kv = {
  async get<T>(pk: string): Promise<T | null> {
    const { Item } = await docClient.send(
      new GetCommand({
        TableName: TABLE_NAME,
        Key: { pk },
      }),
    );
    if (!Item || isExpired(Item.expires_at)) return null;
    return (Item.data as T) ?? null;
  },

  async consume<T>(pk: string): Promise<T | null> {
    const { Attributes } = await docClient.send(
      new DeleteCommand({
        TableName: TABLE_NAME,
        Key: { pk },
        ReturnValues: "ALL_OLD",
      }),
    );
    if (!Attributes || isExpired(Attributes.expires_at)) return null;
    return (Attributes.data as T) ?? null;
  },

  async set<T>(pk: string, data: T, ttlSeconds?: number): Promise<void> {
    const item: { pk: string; data: T; expires_at?: number } = {
      pk,
      data,
    };

    if (ttlSeconds !== undefined) {
      item.expires_at = Math.floor(Date.now() / 1000) + ttlSeconds;
    }

    await docClient.send(
      new PutCommand({
        TableName: TABLE_NAME,
        Item: item,
      }),
    );
  },

  async delete(pk: string): Promise<void> {
    await docClient.send(
      new DeleteCommand({
        TableName: TABLE_NAME,
        Key: { pk },
      }),
    );
  },
};
