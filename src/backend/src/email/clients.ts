import {
  DeleteObjectCommand,
  GetObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";

const s3Client = new S3Client({});
const sesClient = new SESv2Client({});

export const getRawEmail = async (
  bucket: string,
  key: string,
): Promise<Buffer> => {
  const response = await s3Client.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    }),
  );

  if (!response.Body) {
    throw new Error(`Empty S3 object body for s3://${bucket}/${key}`);
  }

  const bytes = await response.Body.transformToByteArray();
  return Buffer.from(bytes);
};

export const deleteRawEmail = async (
  bucket: string,
  key: string,
): Promise<void> => {
  await s3Client.send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: key,
    }),
  );
};

export const sendRawEmail = async (
  rawMessage: Buffer,
  destinations: string[],
): Promise<void> => {
  await sesClient.send(
    new SendEmailCommand({
      Destination: {
        ToAddresses: destinations,
      },
      Content: {
        Raw: {
          Data: rawMessage,
        },
      },
    }),
  );
};
