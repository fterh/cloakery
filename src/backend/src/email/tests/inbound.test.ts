import type { SESEvent } from "aws-lambda";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteExpiredAliasesByUserId,
  getInboundAliasTarget,
  incrementEmailsForwarded,
  incrementSpamBlocked,
} from "../../lib/db.js";
import { encodeStatelessSender } from "../address.js";
import { deleteRawEmail, getRawEmail, sendRawEmail } from "../clients.js";
import { handler } from "../handler.js";

vi.mock("../../lib/db.js", () => ({
  deleteExpiredAliasesByUserId: vi.fn(),
  getInboundAliasTarget: vi.fn(),
  incrementEmailsForwarded: vi.fn(),
  incrementSpamBlocked: vi.fn(),
}));

vi.mock("../clients.js", () => ({
  getRawEmail: vi.fn(),
  deleteRawEmail: vi.fn(),
  sendRawEmail: vi.fn(),
}));

const makeRecord = (overrides?: {
  recipients?: string[];
  source?: string;
  commonHeadersFrom?: string[];
  subject?: string;
  spamStatus?: string;
  virusStatus?: string;
  messageId?: string;
}) => ({
  eventSource: "aws:ses",
  eventVersion: "1.0",
  ses: {
    mail: {
      timestamp: "2026-12-08T00:00:00.000Z",
      source: overrides?.source ?? "sender@example.com",
      messageId: overrides?.messageId ?? "msg-123",
      destination: overrides?.recipients ?? ["shopping@alice.cloakery.io"],
      headersTruncated: false,
      headers: [],
      commonHeaders: {
        subject: overrides?.subject ?? "Test Subject",
        returnPath: overrides?.source ?? "sender@example.com",
        from: overrides?.commonHeadersFrom ?? [
          overrides?.source ?? "sender@example.com",
        ],
        to: overrides?.recipients ?? ["shopping@alice.cloakery.io"],
        date: "Tue, 8 Dec 2026 00:00:00 +0000",
        messageId: "<msg-123@example.com>",
      },
    },
    receipt: {
      timestamp: "2026-12-08T00:00:00.000Z",
      processingTimeMillis: 100,
      recipients: overrides?.recipients ?? ["shopping@alice.cloakery.io"],
      spamVerdict: { status: overrides?.spamStatus ?? "PASS" },
      virusVerdict: { status: overrides?.virusStatus ?? "PASS" },
      spfVerdict: { status: "PASS" },
      dkimVerdict: { status: "PASS" },
      dmarcVerdict: { status: "PASS" },
      action: {
        type: "Lambda",
        functionArn: "arn:aws:lambda:us-west-1:123456789012:function:inbound",
        invocationType: "Event",
      },
    },
  },
});

const makeSesEvent = (overrides?: Parameters<typeof makeRecord>[0]): SESEvent =>
  ({
    Records: [makeRecord(overrides)],
  }) as unknown as SESEvent;

describe("inbound email handler", () => {
  const originalDomain = process.env.EMAIL_DOMAIN;
  const originalBucket = process.env.INBOUND_BUCKET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.EMAIL_DOMAIN = originalDomain ?? "cloakery.io";
    process.env.INBOUND_BUCKET = originalBucket ?? "test-inbound-bucket";
    vi.mocked(deleteRawEmail).mockResolvedValue(undefined);
    vi.mocked(sendRawEmail).mockResolvedValue(undefined);
    vi.mocked(incrementEmailsForwarded).mockResolvedValue(undefined);
    vi.mocked(incrementSpamBlocked).mockResolvedValue(undefined);
  });

  afterEach(() => {
    process.env.EMAIL_DOMAIN = originalDomain;
    process.env.INBOUND_BUCKET = originalBucket;
  });

  it("forwards email for an active alias, increments emails_forwarded, and deletes S3 object", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
    });

    const rawEml = Buffer.from(
      [
        "From: Store Support <support@store.com>",
        "To: shopping@alice.cloakery.io",
        "Subject: Receipt",
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "Thank you for your order.",
      ].join("\r\n"),
      "utf8",
    );
    vi.mocked(getRawEmail).mockResolvedValue(rawEml);

    await handler(
      makeSesEvent({
        source: "bounce@store.com",
        recipients: ["shopping@alice.cloakery.io"],
      }),
    );

    expect(getRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    const call = vi.mocked(sendRawEmail).mock.calls[0];
    if (!call) throw new Error("Expected sendRawEmail to be called");
    const [sentBuf, destinations] = call;
    const sentText = sentBuf.toString("utf8");
    const expectedReplyAddress = `shopping+${encodeStatelessSender("support@store.com")}@alice.cloakery.io`;
    expect(destinations).toEqual(["alice.real@gmail.com"]);
    expect(sentText).toContain(
      `From: "Store Support (support@store.com)" <${expectedReplyAddress}>`,
    );
    expect(sentText).toContain(`Reply-To: ${expectedReplyAddress}`);
    expect(sentText).not.toContain(
      `From: "Store Support (support@store.com)" <shopping@alice.cloakery.io>`,
    );
    expect(expectedReplyAddress).not.toContain("=");
    expect(sentText).toContain("Thank you for your order.");
    expect(incrementEmailsForwarded).toHaveBeenCalledWith("alias-1");
    expect(incrementSpamBlocked).not.toHaveBeenCalled();
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
  });

  it("forwards multipart HTML email with attachment preserving boundary and exact attachment bytes", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
    });

    const attachmentBase64 = Buffer.from("%PDF-1.4\0\x01\x02binary").toString(
      "base64",
    );
    const rawBody = [
      "--mix-boundary",
      'Content-Type: text/html; charset="utf-8"',
      "",
      "<p>Your invoice is attached.</p>",
      "--mix-boundary",
      'Content-Type: application/pdf; name="invoice.pdf"',
      'Content-Disposition: attachment; filename="invoice.pdf"',
      "Content-Transfer-Encoding: base64",
      "",
      attachmentBase64,
      "--mix-boundary--",
      "",
    ].join("\r\n");

    const rawEml = Buffer.from(
      [
        "From: Billing <billing@vendor.com>",
        "To: shopping@alice.cloakery.io",
        "Subject: Invoice #42",
        "MIME-Version: 1.0",
        'Content-Type: multipart/mixed; boundary="mix-boundary"',
        "",
        rawBody,
      ].join("\r\n"),
      "utf8",
    );
    vi.mocked(getRawEmail).mockResolvedValue(rawEml);

    await handler(makeSesEvent({ source: "billing@vendor.com" }));

    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    const [sentBuf, destinations] = vi.mocked(sendRawEmail).mock.calls[0] ?? [];
    const sentText = sentBuf?.toString("utf8") ?? "";
    const expectedReplyAddress = `shopping+${encodeStatelessSender("billing@vendor.com")}@alice.cloakery.io`;
    expect(destinations).toEqual(["alice.real@gmail.com"]);
    expect(sentText).toContain(
      'Content-Type: multipart/mixed; boundary="mix-boundary"',
    );
    expect(sentText).toContain(`Reply-To: ${expectedReplyAddress}`);
    expect(sentText.endsWith(`\r\n\r\n${rawBody}`)).toBe(true);
    expect(incrementEmailsForwarded).toHaveBeenCalledWith("alias-1");
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
  });

  it("forwards inline and sends precautionary .eml attachment when Reply-To local-part exceeds 64 chars", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping-orders",
      isActive: true,
    });

    const longSender =
      "very.long.sender.address@some-long-corporate-domain.example.com";
    const rawEml = Buffer.from(
      [
        `From: Corporate <${longSender}>`,
        "To: shopping-orders@alice.cloakery.io",
        "Subject: Statement",
        "",
        "Statement attached.",
      ].join("\r\n"),
      "utf8",
    );
    vi.mocked(getRawEmail).mockResolvedValue(rawEml);

    await handler(
      makeSesEvent({
        source: longSender,
        subject: "Statement",
        recipients: ["shopping-orders@alice.cloakery.io"],
      }),
    );

    expect(sendRawEmail).toHaveBeenCalledTimes(2);
    const [inlineBuf, inlineDest] = vi.mocked(sendRawEmail).mock.calls[0] ?? [];
    const [precautionaryBuf, precautionaryDest] =
      vi.mocked(sendRawEmail).mock.calls[1] ?? [];

    const expectedReplyAddress = `shopping-orders+${encodeStatelessSender(longSender)}@alice.cloakery.io`;
    expect(inlineDest).toEqual(["alice.real@gmail.com"]);
    expect(inlineBuf?.toString("utf8")).toContain(
      `Reply-To: ${expectedReplyAddress}`,
    );

    const precautionaryText = precautionaryBuf?.toString("utf8") ?? "";
    expect(precautionaryDest).toEqual(["alice.real@gmail.com"]);
    expect(precautionaryText).toContain(
      "Subject: [Cloakery] Delivery fallback: Statement",
    );
    expect(precautionaryText).toContain('filename="original.eml"');
    expect(precautionaryText.replace(/\r\n/g, "")).toContain(
      rawEml.toString("base64"),
    );

    expect(incrementEmailsForwarded).toHaveBeenCalledWith("alias-1");
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
  });

  it("sends fallback .eml only once and keeps S3 object when inline send fails for >64-char Reply-To", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping-orders",
      isActive: true,
    });

    const longSender =
      "very.long.sender.address@some-long-corporate-domain.example.com";
    const rawEml = Buffer.from(
      `From: Corporate <${longSender}>\r\nSubject: Statement\r\n\r\nBody`,
      "utf8",
    );
    vi.mocked(getRawEmail).mockResolvedValue(rawEml);
    vi.mocked(sendRawEmail)
      .mockRejectedValueOnce(new Error("Address rejected"))
      .mockResolvedValueOnce(undefined);

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await handler(
      makeSesEvent({
        source: longSender,
        subject: "Statement",
        recipients: ["shopping-orders@alice.cloakery.io"],
      }),
    );
    consoleSpy.mockRestore();

    expect(sendRawEmail).toHaveBeenCalledTimes(2);
    const [, fallbackDest] = vi.mocked(sendRawEmail).mock.calls[1] ?? [];
    expect(fallbackDest).toEqual(["alice.real@gmail.com"]);
    expect(incrementEmailsForwarded).not.toHaveBeenCalled();
    expect(deleteRawEmail).not.toHaveBeenCalled();
  });

  it("processes mixed recipients in a single email: forwards active, blocks inactive, ignores unknown, and deletes S3 once", async () => {
    vi.mocked(getInboundAliasTarget)
      .mockResolvedValueOnce({
        aliasId: "alias-active",
        userId: "user-1",
        username: "alice",
        realEmail: "alice.real@gmail.com",
        alias: "active-one",
        isActive: true,
      })
      .mockResolvedValueOnce({
        aliasId: "alias-paused",
        userId: "user-1",
        username: "alice",
        realEmail: "alice.real@gmail.com",
        alias: "paused-one",
        isActive: false,
      })
      .mockResolvedValueOnce(null);

    const rawEml = Buffer.from(
      "From: s@example.com\r\nSubject: Mixed\r\n\r\nHello",
      "utf8",
    );
    vi.mocked(getRawEmail).mockResolvedValue(rawEml);

    await handler(
      makeSesEvent({
        source: "s@example.com",
        recipients: [
          "active-one@alice.cloakery.io",
          "paused-one@alice.cloakery.io",
          "unknown-one@alice.cloakery.io",
        ],
      }),
    );

    expect(getRawEmail).toHaveBeenCalledTimes(1);
    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    expect(incrementEmailsForwarded).toHaveBeenCalledTimes(1);
    expect(incrementEmailsForwarded).toHaveBeenCalledWith("alias-active");
    expect(incrementSpamBlocked).toHaveBeenCalledTimes(1);
    expect(incrementSpamBlocked).toHaveBeenCalledWith("alias-paused");
    expect(deleteRawEmail).toHaveBeenCalledTimes(1);
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
  });

  it("processes multiple SES records in one event independently and deletes each S3 object", async () => {
    vi.mocked(getInboundAliasTarget)
      .mockResolvedValueOnce({
        aliasId: "alias-1",
        userId: "user-1",
        username: "alice",
        realEmail: "alice.real@gmail.com",
        alias: "first",
        isActive: true,
      })
      .mockResolvedValueOnce({
        aliasId: "alias-2",
        userId: "user-2",
        username: "bob",
        realEmail: "bob.real@gmail.com",
        alias: "second",
        isActive: true,
      });

    vi.mocked(getRawEmail)
      .mockResolvedValueOnce(
        Buffer.from("From: a@example.com\r\nSubject: 1\r\n\r\nOne", "utf8"),
      )
      .mockResolvedValueOnce(
        Buffer.from("From: b@example.com\r\nSubject: 2\r\n\r\nTwo", "utf8"),
      );

    await handler({
      Records: [
        makeRecord({
          messageId: "msg-1",
          recipients: ["first@alice.cloakery.io"],
        }),
        makeRecord({
          messageId: "msg-2",
          recipients: ["second@bob.cloakery.io"],
        }),
      ],
    } as unknown as SESEvent);

    expect(sendRawEmail).toHaveBeenCalledTimes(2);
    expect(deleteRawEmail).toHaveBeenNthCalledWith(
      1,
      "test-inbound-bucket",
      "inbound/msg-1",
    );
    expect(deleteRawEmail).toHaveBeenNthCalledWith(
      2,
      "test-inbound-bucket",
      "inbound/msg-2",
    );
  });

  it("falls back to record.ses.mail.source when raw .eml lacks a From header", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
    });

    vi.mocked(getRawEmail).mockResolvedValue(
      Buffer.from("Subject: No From Header\r\n\r\nBody", "utf8"),
    );

    await handler(makeSesEvent({ source: "envelope@sender.org" }));

    const [sentBuf] = vi.mocked(sendRawEmail).mock.calls[0] ?? [];
    const sentText = sentBuf?.toString("utf8") ?? "";
    const expectedReply = `shopping+${encodeStatelessSender("envelope@sender.org")}@alice.cloakery.io`;
    expect(sentText).toContain(
      `From: "envelope@sender.org" <${expectedReply}>`,
    );
    expect(sentText).toContain(`Reply-To: ${expectedReply}`);
  });

  it("silently drops unknown aliases without fetching or sending, and deletes S3 object", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue(null);

    await handler(makeSesEvent());

    expect(getRawEmail).not.toHaveBeenCalled();
    expect(sendRawEmail).not.toHaveBeenCalled();
    expect(incrementEmailsForwarded).not.toHaveBeenCalled();
    expect(incrementSpamBlocked).not.toHaveBeenCalled();
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
  });

  it("silently drops paused/inactive aliases, increments spam_blocked, and deletes S3 object", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: false,
    });

    await handler(makeSesEvent());

    expect(getRawEmail).not.toHaveBeenCalled();
    expect(sendRawEmail).not.toHaveBeenCalled();
    expect(incrementSpamBlocked).toHaveBeenCalledWith("alias-1");
    expect(incrementEmailsForwarded).not.toHaveBeenCalled();
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
  });

  it("silently drops spam or virus FAIL verdicts, increments spam_blocked, and deletes S3 object", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
    });

    await handler(makeSesEvent({ spamStatus: "FAIL" }));
    await handler(makeSesEvent({ virusStatus: "FAIL", messageId: "msg-456" }));

    expect(getRawEmail).not.toHaveBeenCalled();
    expect(sendRawEmail).not.toHaveBeenCalled();
    expect(incrementSpamBlocked).toHaveBeenCalledTimes(2);
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-456",
    );
  });

  it("skips mismatched stage domains and invalid addresses cleanly", async () => {
    await handler(
      makeSesEvent({
        recipients: [
          "shopping@alice.dev.cloakery.io",
          "support@cloakery.io",
          "not-an-email",
        ],
      }),
    );

    expect(getInboundAliasTarget).not.toHaveBeenCalled();
    expect(getRawEmail).not.toHaveBeenCalled();
    expect(sendRawEmail).not.toHaveBeenCalled();
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
  });

  it("errors out, logs to CloudWatch, and sends error reply when user sends directly to plain alias", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await handler(
      makeSesEvent({
        source: "ALICE.REAL@gmail.com",
        subject: "Direct test",
        recipients: ["shopping@alice.cloakery.io"],
      }),
    );

    expect(errorSpy).toHaveBeenCalledWith(
      "User sent email directly to plain alias address",
      expect.objectContaining({
        messageId: "msg-123",
        aliasId: "alias-1",
        aliasAddress: "shopping@alice.cloakery.io",
      }),
    );
    errorSpy.mockRestore();

    expect(getRawEmail).not.toHaveBeenCalled();
    expect(incrementEmailsForwarded).not.toHaveBeenCalled();
    expect(incrementSpamBlocked).not.toHaveBeenCalled();
    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    const [errBuf, dest] = vi.mocked(sendRawEmail).mock.calls[0] ?? [];
    const errText = errBuf?.toString("utf8") ?? "";
    expect(dest).toEqual(["alice.real@gmail.com"]);
    expect(errText).toContain("From: shopping@alice.cloakery.io");
    expect(errText).toContain(
      "Subject: [Cloakery] Cannot send directly to alias: Direct test",
    );
    expect(errText).toContain(
      "Sending directly to an alias address is not supported",
    );
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
  });

  it("errors out on direct self-send even for paused alias or MIME-only From, and retains S3 if notice fails", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValueOnce({
      aliasId: "alias-paused",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: false,
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await handler(
      makeSesEvent({
        source: "bounce@gmail.com",
        commonHeadersFrom: ['"Alice" <alice.real@gmail.com>'],
        subject: "Paused direct send",
      }),
    );

    expect(incrementSpamBlocked).not.toHaveBeenCalled();
    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    expect(deleteRawEmail).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    vi.mocked(getInboundAliasTarget).mockResolvedValueOnce({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
    });
    vi.mocked(getRawEmail).mockResolvedValueOnce(
      Buffer.from(
        "From: alice.real@gmail.com\r\nSubject: MIME Self\r\n\r\nBody",
        "utf8",
      ),
    );
    vi.mocked(sendRawEmail).mockRejectedValueOnce(new Error("SES fail"));

    await handler(
      makeSesEvent({
        source: "bounce@other.com",
        commonHeadersFrom: [],
        subject: "MIME Self",
      }),
    );

    expect(incrementEmailsForwarded).not.toHaveBeenCalled();
    expect(incrementSpamBlocked).not.toHaveBeenCalled();
    expect(deleteRawEmail).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("sends fallback diagnostic email with raw .eml attached and does NOT delete S3 when inline send fails", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
    });

    const rawEml = Buffer.from(
      "From: weird@sender.com\r\nSubject: Weird\r\n\r\nBody",
      "utf8",
    );
    vi.mocked(getRawEmail).mockResolvedValue(rawEml);
    vi.mocked(sendRawEmail)
      .mockRejectedValueOnce(new Error("SES inline rejected"))
      .mockResolvedValueOnce(undefined);

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await handler(
      makeSesEvent({ subject: "Weird", source: "weird@sender.com" }),
    );
    consoleSpy.mockRestore();

    expect(sendRawEmail).toHaveBeenCalledTimes(2);
    const call = vi.mocked(sendRawEmail).mock.calls[1];
    if (!call) throw new Error("Expected fallback sendRawEmail to be called");
    const [fallbackBuf, destinations] = call;
    const fallbackText = fallbackBuf.toString("utf8");
    expect(destinations).toEqual(["alice.real@gmail.com"]);
    expect(fallbackText).toContain(
      "Subject: [Cloakery] Delivery fallback: Weird",
    );
    expect(fallbackText).toContain("SES inline rejected");
    expect(fallbackText).toContain(rawEml.toString("base64"));
    expect(incrementEmailsForwarded).not.toHaveBeenCalled();
    expect(deleteRawEmail).not.toHaveBeenCalled();
  });

  it("does NOT delete S3 object when an exception occurs during DB lookup or getRawEmail", async () => {
    vi.mocked(getInboundAliasTarget).mockRejectedValueOnce(
      new Error("DB connection failed"),
    );
    await expect(handler(makeSesEvent())).rejects.toThrow(
      "DB connection failed",
    );
    expect(deleteRawEmail).not.toHaveBeenCalled();

    vi.mocked(getInboundAliasTarget).mockResolvedValueOnce({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
    });
    vi.mocked(getRawEmail).mockRejectedValueOnce(new Error("S3 read error"));

    await expect(handler(makeSesEvent())).rejects.toThrow("S3 read error");
    expect(deleteRawEmail).not.toHaveBeenCalled();
  });

  it("continues forwarding remaining targets if one target fails both inline and fallback sends, and does NOT delete S3", async () => {
    vi.mocked(getInboundAliasTarget)
      .mockResolvedValueOnce({
        aliasId: "alias-1",
        userId: "user-1",
        username: "alice",
        realEmail: "alice.real@gmail.com",
        alias: "first",
        isActive: true,
      })
      .mockResolvedValueOnce({
        aliasId: "alias-2",
        userId: "user-2",
        username: "bob",
        realEmail: "bob.real@gmail.com",
        alias: "second",
        isActive: true,
      });

    vi.mocked(getRawEmail).mockResolvedValue(
      Buffer.from("From: s@ex.com\r\nSubject: Multi\r\n\r\nHi", "utf8"),
    );
    vi.mocked(sendRawEmail)
      .mockRejectedValueOnce(new Error("Target 1 inline fail"))
      .mockRejectedValueOnce(new Error("Target 1 fallback fail"))
      .mockResolvedValueOnce(undefined);

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await handler(
      makeSesEvent({
        recipients: ["first@alice.cloakery.io", "second@bob.cloakery.io"],
      }),
    );
    consoleSpy.mockRestore();

    expect(sendRawEmail).toHaveBeenCalledTimes(3);
    expect(incrementEmailsForwarded).toHaveBeenCalledTimes(1);
    expect(incrementEmailsForwarded).toHaveBeenCalledWith("alias-2");
    expect(deleteRawEmail).not.toHaveBeenCalled();
  });

  it("swallows and logs S3 deleteRawEmail errors after successful forwarding", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
    });
    vi.mocked(getRawEmail).mockResolvedValue(
      Buffer.from("From: s@ex.com\r\nSubject: Hi\r\n\r\nHello", "utf8"),
    );
    vi.mocked(deleteRawEmail).mockRejectedValueOnce(new Error("S3 delete err"));

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(handler(makeSesEvent())).resolves.toBeUndefined();
    expect(consoleSpy).toHaveBeenCalledWith(
      "Failed to delete staged inbound email",
      expect.objectContaining({
        messageId: "msg-123",
        error: "S3 delete err",
      }),
    );
    consoleSpy.mockRestore();

    expect(incrementEmailsForwarded).toHaveBeenCalledWith("alias-1");
  });

  it("throws immediately when EMAIL_DOMAIN or INBOUND_BUCKET is missing", async () => {
    delete process.env.EMAIL_DOMAIN;
    await expect(handler(makeSesEvent())).rejects.toThrow(
      "Missing EMAIL_DOMAIN or INBOUND_BUCKET environment variables",
    );

    process.env.EMAIL_DOMAIN = "cloakery.io";
    delete process.env.INBOUND_BUCKET;
    await expect(handler(makeSesEvent())).rejects.toThrow(
      "Missing EMAIL_DOMAIN or INBOUND_BUCKET environment variables",
    );

    expect(getInboundAliasTarget).not.toHaveBeenCalled();
    expect(getRawEmail).not.toHaveBeenCalled();
    expect(sendRawEmail).not.toHaveBeenCalled();
  });

  it("forwards inbound email normally when expiresAt is in the future", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
      expiresAt: new Date("2026-12-13T06:00:01.000Z"),
    });
    vi.mocked(getRawEmail).mockResolvedValue(
      Buffer.from("From: s@ex.com\r\nSubject: Hi\r\n\r\nHello", "utf8"),
    );

    await handler(makeSesEvent());

    expect(deleteExpiredAliasesByUserId).not.toHaveBeenCalled();
    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    expect(incrementEmailsForwarded).toHaveBeenCalledWith("alias-1");
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
    vi.useRealTimers();
  });

  it("silently drops and lazy-deletes when expiresAt is in the past or equal to now", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-12-13T06:00:00.000Z");
    vi.setSystemTime(now);

    for (const expiresAt of [
      new Date("2026-12-13T05:59:59.000Z"),
      new Date("2026-12-13T06:00:00.000Z"),
    ]) {
      vi.clearAllMocks();
      vi.mocked(getInboundAliasTarget).mockResolvedValue({
        aliasId: "alias-1",
        userId: "user-1",
        username: "alice",
        realEmail: "alice.real@gmail.com",
        alias: "shopping",
        isActive: true,
        expiresAt,
      });

      await handler(
        makeSesEvent({
          source: "alice.real@gmail.com",
          commonHeadersFrom: ["alice.real@gmail.com"],
        }),
      );

      expect(deleteExpiredAliasesByUserId).toHaveBeenCalledWith("user-1");
      expect(getRawEmail).not.toHaveBeenCalled();
      expect(sendRawEmail).not.toHaveBeenCalled();
      expect(incrementEmailsForwarded).not.toHaveBeenCalled();
      expect(incrementSpamBlocked).not.toHaveBeenCalled();
      expect(deleteRawEmail).toHaveBeenCalledWith(
        "test-inbound-bucket",
        "inbound/msg-123",
      );
    }
    vi.useRealTimers();
  });

  it("lazy-deletes at most once per record via targetCache when inbound and outbound target the same expired alias", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
    const encoded = encodeStatelessSender("other@example.com");
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
      expiresAt: new Date("2026-12-13T05:00:00.000Z"),
    });

    await handler(
      makeSesEvent({
        recipients: [
          "shopping@alice.cloakery.io",
          `shopping+${encoded}@alice.cloakery.io`,
        ],
      }),
    );

    expect(getInboundAliasTarget).toHaveBeenCalledTimes(1);
    expect(deleteExpiredAliasesByUserId).toHaveBeenCalledTimes(1);
    expect(deleteExpiredAliasesByUserId).toHaveBeenCalledWith("user-1");
    expect(sendRawEmail).not.toHaveBeenCalled();
    expect(deleteRawEmail).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("still drops silently and cleans up S3 when lazy-deletion rejects", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      aliasId: "alias-1",
      userId: "user-1",
      username: "alice",
      realEmail: "alice.real@gmail.com",
      alias: "shopping",
      isActive: true,
      expiresAt: new Date("2026-12-13T05:00:00.000Z"),
    });
    vi.mocked(deleteExpiredAliasesByUserId).mockRejectedValueOnce(
      new Error("DB error"),
    );

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(handler(makeSesEvent())).resolves.toBeUndefined();
    expect(consoleSpy).toHaveBeenCalledWith(
      "Failed to lazy-delete expired aliases during email processing",
      expect.objectContaining({
        userId: "user-1",
        aliasId: "alias-1",
        error: "DB error",
      }),
    );
    consoleSpy.mockRestore();

    expect(sendRawEmail).not.toHaveBeenCalled();
    expect(incrementEmailsForwarded).not.toHaveBeenCalled();
    expect(incrementSpamBlocked).not.toHaveBeenCalled();
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/msg-123",
    );
    vi.useRealTimers();
  });
});
