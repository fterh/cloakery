import {
  DeleteObjectCommand,
  GetObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteRawEmail, getRawEmail, sendRawEmail } from "../clients.js";

describe("email AWS SDK clients", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("getRawEmail sends GetObjectCommand and returns a Buffer from Body.transformToByteArray", async () => {
    const expected = Buffer.from("Subject: Hello\r\n\r\nBody", "utf8");
    const sendSpy = vi.spyOn(S3Client.prototype, "send").mockResolvedValueOnce({
      Body: {
        transformToByteArray: vi
          .fn()
          .mockResolvedValue(new Uint8Array(expected)),
      },
    } as never);

    const result = await getRawEmail("inbound-bucket", "inbound/msg-1");

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const cmd = sendSpy.mock.calls[0]?.[0];
    expect(cmd).toBeInstanceOf(GetObjectCommand);
    expect((cmd as GetObjectCommand).input).toEqual({
      Bucket: "inbound-bucket",
      Key: "inbound/msg-1",
    });
    expect(result).toEqual(expected);
  });

  it("getRawEmail throws when S3 returns an empty Body", async () => {
    vi.spyOn(S3Client.prototype, "send").mockResolvedValueOnce({
      Body: undefined,
    } as never);

    await expect(
      getRawEmail("inbound-bucket", "inbound/missing"),
    ).rejects.toThrow(
      "Empty S3 object body for s3://inbound-bucket/inbound/missing",
    );
  });

  it("deleteRawEmail sends DeleteObjectCommand with exact Bucket and Key", async () => {
    const sendSpy = vi
      .spyOn(S3Client.prototype, "send")
      .mockResolvedValueOnce({} as never);

    await deleteRawEmail("inbound-bucket", "inbound/msg-1");

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const cmd = sendSpy.mock.calls[0]?.[0];
    expect(cmd).toBeInstanceOf(DeleteObjectCommand);
    expect((cmd as DeleteObjectCommand).input).toEqual({
      Bucket: "inbound-bucket",
      Key: "inbound/msg-1",
    });
  });

  it("sendRawEmail sends SESv2 SendEmailCommand with Destination and Raw Data", async () => {
    const raw = Buffer.from("From: a@b.com\r\n\r\nHi", "utf8");
    const sendSpy = vi
      .spyOn(SESv2Client.prototype, "send")
      .mockResolvedValueOnce({} as never);

    await sendRawEmail(raw, ["alice@example.com"]);

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const cmd = sendSpy.mock.calls[0]?.[0];
    expect(cmd).toBeInstanceOf(SendEmailCommand);
    expect((cmd as SendEmailCommand).input).toEqual({
      Destination: {
        ToAddresses: ["alice@example.com"],
      },
      Content: {
        Raw: {
          Data: raw,
        },
      },
    });
  });
});
