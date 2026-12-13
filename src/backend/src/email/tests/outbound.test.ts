import type { SESEvent, SESEventRecord } from "aws-lambda";
import PostalMime from "postal-mime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteExpiredAliasesByUserId,
  getInboundAliasTarget,
  type InboundAliasTarget,
  incrementEmailsForwarded,
  incrementSpamBlocked,
} from "../../lib/db.js";
import { encodeStatelessSender, parseOutboundRecipient } from "../address.js";
import { deleteRawEmail, getRawEmail, sendRawEmail } from "../clients.js";
import { handler } from "../handler.js";
import { processOutboundTarget, verifyOutboundSender } from "../outbound.js";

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
  source?: string;
  subject?: string;
  spamStatus?: string;
  virusStatus?: string;
  spfStatus?: string;
  dkimStatus?: string;
  dmarcStatus?: string;
  recipients?: string[];
  messageId?: string;
}): SESEventRecord =>
  ({
    eventSource: "aws:ses",
    eventVersion: "1.0",
    ses: {
      mail: {
        timestamp: "2026-12-08T00:00:00.000Z",
        source: overrides?.source ?? "alice.real@gmail.com",
        messageId: overrides?.messageId ?? "out-msg-1",
        destination: overrides?.recipients ?? ["shop+abc@alice.cloakery.io"],
        headersTruncated: false,
        headers: [],
        commonHeaders: {
          subject: overrides?.subject ?? "Re: Order",
          returnPath: overrides?.source ?? "alice.real@gmail.com",
          from: [overrides?.source ?? "alice.real@gmail.com"],
          to: overrides?.recipients ?? ["shop+abc@alice.cloakery.io"],
          date: "Tue, 8 Dec 2026 00:00:00 +0000",
          messageId: "<out-msg-1@gmail.com>",
        },
      },
      receipt: {
        timestamp: "2026-12-08T00:00:00.000Z",
        processingTimeMillis: 100,
        recipients: overrides?.recipients ?? ["shop+abc@alice.cloakery.io"],
        spamVerdict: { status: overrides?.spamStatus ?? "PASS" },
        virusVerdict: { status: overrides?.virusStatus ?? "PASS" },
        spfVerdict: { status: overrides?.spfStatus ?? "PASS" },
        dkimVerdict: { status: overrides?.dkimStatus ?? "PASS" },
        dmarcVerdict: { status: overrides?.dmarcStatus ?? "PASS" },
        action: {
          type: "Lambda",
          functionArn: "arn:aws:lambda:us-west-1:123456789012:function:email",
          invocationType: "Event",
        },
      },
    },
  }) as unknown as SESEventRecord;

const activeTarget: InboundAliasTarget = {
  aliasId: "alias-1",
  userId: "user-1",
  username: "alice",
  realEmail: "alice.real@gmail.com",
  alias: "shop",
  isActive: true,
};

describe("verifyOutboundSender", () => {
  it("allows DMARC PASS when single From header matches realEmail case-insensitively", async () => {
    const raw = Buffer.from(
      "From: Alice <ALICE.REAL@Gmail.com>\r\nSubject: Hi\r\n\r\nBody",
      "utf8",
    );
    const parsed = await PostalMime.parse(raw);
    const result = verifyOutboundSender(
      makeRecord({ dmarcStatus: "PASS", spfStatus: "FAIL" }),
      parsed,
      "alice.real@gmail.com",
    );
    expect(result).toEqual({
      ok: true,
      senderEmail: "ALICE.REAL@Gmail.com",
    });
  });

  it("allows DMARC GRAY when SPF PASS and envelope mail.source matches realEmail", async () => {
    const raw = Buffer.from(
      "From: alice.real@gmail.com\r\nSubject: Hi\r\n\r\nBody",
      "utf8",
    );
    const parsed = await PostalMime.parse(raw);
    const result = verifyOutboundSender(
      makeRecord({
        dmarcStatus: "GRAY",
        spfStatus: "PASS",
        source: "ALICE.REAL@gmail.com",
      }),
      parsed,
      "alice.real@gmail.com",
    );
    expect(result).toEqual({
      ok: true,
      senderEmail: "alice.real@gmail.com",
    });
  });

  it("rejects mismatched From address", async () => {
    const raw = Buffer.from(
      "From: Attacker <attacker@evil.com>\r\nSubject: Hi\r\n\r\nBody",
      "utf8",
    );
    const parsed = await PostalMime.parse(raw);
    const result = verifyOutboundSender(
      makeRecord({ source: "attacker@evil.com", dmarcStatus: "PASS" }),
      parsed,
      "alice.real@gmail.com",
    );
    expect(result).toEqual({
      ok: false,
      attemptedSender: "attacker@evil.com",
      reason:
        "Sender (attacker@evil.com) does not match the registered email address for this alias",
    });
  });

  it("rejects missing From, duplicate From headers, and multi-address From headers", async () => {
    const missingFrom = await PostalMime.parse(
      Buffer.from("Subject: No From\r\n\r\nBody", "utf8"),
    );
    expect(
      verifyOutboundSender(makeRecord(), missingFrom, "alice.real@gmail.com"),
    ).toEqual({
      ok: false,
      attemptedSender: "alice.real@gmail.com",
      reason: "Missing From header",
    });

    const duplicateFrom = await PostalMime.parse(
      Buffer.from(
        "From: alice.real@gmail.com\r\nFrom: attacker@evil.com\r\nSubject: Dup\r\n\r\nBody",
        "utf8",
      ),
    );
    expect(
      verifyOutboundSender(makeRecord(), duplicateFrom, "alice.real@gmail.com"),
    ).toEqual({
      ok: false,
      attemptedSender: "alice.real@gmail.com",
      reason: "Multiple From headers are not allowed",
    });

    const multiAddressFrom = await PostalMime.parse(
      Buffer.from(
        "From: alice.real@gmail.com, attacker@evil.com\r\nSubject: Multi\r\n\r\nBody",
        "utf8",
      ),
    );
    expect(
      verifyOutboundSender(
        makeRecord(),
        multiAddressFrom,
        "alice.real@gmail.com",
      ),
    ).toEqual({
      ok: false,
      attemptedSender: "alice.real@gmail.com, attacker@evil.com",
      reason: "From header must contain exactly one email address",
    });
  });

  it("rejects DMARC FAIL even when SPF and DKIM pass", async () => {
    const parsed = await PostalMime.parse(
      Buffer.from("From: alice.real@gmail.com\r\nSubject: Hi\r\n\r\nBody"),
    );
    const result = verifyOutboundSender(
      makeRecord({
        dmarcStatus: "FAIL",
        spfStatus: "PASS",
        dkimStatus: "PASS",
      }),
      parsed,
      "alice.real@gmail.com",
    );
    expect(result).toEqual({
      ok: false,
      attemptedSender: "alice.real@gmail.com",
      reason: "Sender failed DMARC authentication",
    });
  });

  it("rejects DMARC GRAY with DKIM PASS alone or unaligned SPF PASS", async () => {
    const parsed = await PostalMime.parse(
      Buffer.from("From: alice.real@gmail.com\r\nSubject: Hi\r\n\r\nBody"),
    );

    expect(
      verifyOutboundSender(
        makeRecord({
          dmarcStatus: "GRAY",
          spfStatus: "FAIL",
          dkimStatus: "PASS",
        }),
        parsed,
        "alice.real@gmail.com",
      ),
    ).toEqual({
      ok: false,
      attemptedSender: "alice.real@gmail.com",
      reason:
        "Sender could not be authenticated (DMARC or aligned SPF required)",
    });

    expect(
      verifyOutboundSender(
        makeRecord({
          dmarcStatus: "GRAY",
          spfStatus: "PASS",
          source: "bounce@attacker-domain.com",
        }),
        parsed,
        "alice.real@gmail.com",
      ),
    ).toEqual({
      ok: false,
      attemptedSender: "alice.real@gmail.com",
      reason:
        "Sender could not be authenticated (DMARC or aligned SPF required)",
    });
  });
});

describe("processOutboundTarget", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(sendRawEmail).mockResolvedValue(undefined);
  });

  it("rewrites headers and sends outbound reply for authenticated active alias", async () => {
    const encoded = encodeStatelessSender("support@store.com");
    const parsedRecipient = parseOutboundRecipient(
      `shop+${encoded}@alice.cloakery.io`,
      "cloakery.io",
    );
    if (!parsedRecipient) throw new Error("Expected parsedRecipient");

    const rawEmail = Buffer.from(
      [
        "From: Alice <alice.real@gmail.com>",
        `To: shop+${encoded}@alice.cloakery.io`,
        "Subject: Re: Receipt",
        "In-Reply-To: <r1@store.com>",
        "X-Originating-IP: 203.0.113.10",
        "",
        "Thanks!",
      ].join("\r\n"),
      "utf8",
    );

    const result = await processOutboundTarget({
      record: makeRecord(),
      target: activeTarget,
      parsedRecipient,
      rawEmail,
      emailDomain: "cloakery.io",
    });

    expect(result).toEqual({ hasError: false });
    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    const [sentBuf, destinations] = vi.mocked(sendRawEmail).mock.calls[0] ?? [];
    const sentText = sentBuf?.toString("utf8") ?? "";
    expect(destinations).toEqual(["support@store.com"]);
    expect(sentText).toContain("From: shop@alice.cloakery.io");
    expect(sentText).toContain("To: support@store.com");
    expect(sentText).toContain("In-Reply-To: <r1@store.com>");
    expect(sentText).not.toContain("alice.real@gmail.com");
    expect(sentText).not.toContain("X-Originating-IP");
  });

  it("drops unauthorized sender, logs to CloudWatch, and emails user notification", async () => {
    const encoded = encodeStatelessSender("support@store.com");
    const parsedRecipient = parseOutboundRecipient(
      `shop+${encoded}@alice.cloakery.io`,
      "cloakery.io",
    );
    if (!parsedRecipient) throw new Error("Expected parsedRecipient");

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rawEmail = Buffer.from(
      "From: stranger@evil.com\r\nSubject: Phish\r\n\r\nHello",
      "utf8",
    );

    const result = await processOutboundTarget({
      record: makeRecord({ source: "stranger@evil.com" }),
      target: activeTarget,
      parsedRecipient,
      rawEmail,
      emailDomain: "cloakery.io",
    });

    expect(result).toEqual({ hasError: false });
    expect(warnSpy).toHaveBeenCalledWith(
      "Dropped unauthorized outbound email attempt",
      expect.objectContaining({
        messageId: "out-msg-1",
        aliasId: "alias-1",
        aliasAddress: "shop@alice.cloakery.io",
        attemptedSender: "stranger@evil.com",
      }),
    );
    warnSpy.mockRestore();

    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    const [noticeBuf, dest] = vi.mocked(sendRawEmail).mock.calls[0] ?? [];
    const noticeText = noticeBuf?.toString("utf8") ?? "";
    expect(dest).toEqual(["alice.real@gmail.com"]);
    expect(noticeText).toContain(
      "Subject: [Cloakery] Unauthorized outbound attempt blocked: Phish",
    );
    expect(noticeText).toContain("Attempted Sender: stranger@evil.com");
    expect(noticeText).toContain("Target Recipient: support@store.com");
  });

  it("blocks paused alias for authenticated user, logs warning, and notifies user", async () => {
    const encoded = encodeStatelessSender("support@store.com");
    const parsedRecipient = parseOutboundRecipient(
      `shop+${encoded}@alice.cloakery.io`,
      "cloakery.io",
    );
    if (!parsedRecipient) throw new Error("Expected parsedRecipient");

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rawEmail = Buffer.from(
      "From: alice.real@gmail.com\r\nSubject: Delayed\r\n\r\nHi",
      "utf8",
    );

    const result = await processOutboundTarget({
      record: makeRecord(),
      target: { ...activeTarget, isActive: false },
      parsedRecipient,
      rawEmail,
      emailDomain: "cloakery.io",
    });

    expect(result).toEqual({ hasError: false });
    expect(warnSpy).toHaveBeenCalledWith(
      "Blocked outbound email for paused alias",
      expect.objectContaining({
        messageId: "out-msg-1",
        aliasId: "alias-1",
      }),
    );
    warnSpy.mockRestore();

    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    const [noticeBuf, dest] = vi.mocked(sendRawEmail).mock.calls[0] ?? [];
    expect(dest).toEqual(["alice.real@gmail.com"]);
    expect(noticeBuf?.toString("utf8")).toContain("currently paused");
  });

  it("logs and emails user on malformed outbound reply address", async () => {
    const parsedRecipient = parseOutboundRecipient(
      "shop+bad1@alice.cloakery.io",
      "cloakery.io",
    );
    if (!parsedRecipient) throw new Error("Expected parsedRecipient");

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const rawEmail = Buffer.from(
      "From: alice.real@gmail.com\r\nSubject: Bad Addr\r\n\r\nHi",
      "utf8",
    );

    const result = await processOutboundTarget({
      record: makeRecord(),
      target: activeTarget,
      parsedRecipient,
      rawEmail,
      emailDomain: "cloakery.io",
    });

    expect(result).toEqual({ hasError: false });
    expect(errorSpy).toHaveBeenCalledWith(
      "Invalid outbound reply address",
      expect.objectContaining({
        messageId: "out-msg-1",
        aliasId: "alias-1",
        error: "Invalid encoded recipient in reply address",
      }),
    );
    errorSpy.mockRestore();

    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    const [noticeBuf, dest] = vi.mocked(sendRawEmail).mock.calls[0] ?? [];
    expect(dest).toEqual(["alice.real@gmail.com"]);
    expect(noticeBuf?.toString("utf8")).toContain(
      "Invalid encoded recipient in reply address",
    );
  });

  it("logs, sends error notice to user, and returns hasError:true when SES send fails", async () => {
    const encoded = encodeStatelessSender("support@store.com");
    const parsedRecipient = parseOutboundRecipient(
      `shop+${encoded}@alice.cloakery.io`,
      "cloakery.io",
    );
    if (!parsedRecipient) throw new Error("Expected parsedRecipient");

    vi.mocked(sendRawEmail)
      .mockRejectedValueOnce(new Error("SES outbound rejected"))
      .mockResolvedValueOnce(undefined);

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const rawEmail = Buffer.from(
      "From: alice.real@gmail.com\r\nSubject: Fail\r\n\r\nHi",
      "utf8",
    );

    const result = await processOutboundTarget({
      record: makeRecord(),
      target: activeTarget,
      parsedRecipient,
      rawEmail,
      emailDomain: "cloakery.io",
    });

    expect(result).toEqual({ hasError: true });
    expect(errorSpy).toHaveBeenCalledWith(
      "Failed to send outbound email",
      expect.objectContaining({
        messageId: "out-msg-1",
        aliasId: "alias-1",
        error: "SES outbound rejected",
      }),
    );
    errorSpy.mockRestore();

    expect(sendRawEmail).toHaveBeenCalledTimes(2);
    const [noticeBuf, dest] = vi.mocked(sendRawEmail).mock.calls[1] ?? [];
    expect(dest).toEqual(["alice.real@gmail.com"]);
    expect(noticeBuf?.toString("utf8")).toContain("SES outbound rejected");
  });

  it("logs secondary error without rejecting when both outbound send and error notice fail", async () => {
    const encoded = encodeStatelessSender("support@store.com");
    const parsedRecipient = parseOutboundRecipient(
      `shop+${encoded}@alice.cloakery.io`,
      "cloakery.io",
    );
    if (!parsedRecipient) throw new Error("Expected parsedRecipient");

    vi.mocked(sendRawEmail)
      .mockRejectedValueOnce(new Error("Primary SES failure"))
      .mockRejectedValueOnce(new Error("Notice SES failure"));

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const rawEmail = Buffer.from(
      "From: alice.real@gmail.com\r\nSubject: Double Fail\r\n\r\nHi",
      "utf8",
    );

    const result = await processOutboundTarget({
      record: makeRecord(),
      target: activeTarget,
      parsedRecipient,
      rawEmail,
      emailDomain: "cloakery.io",
    });

    expect(result).toEqual({ hasError: true });
    expect(errorSpy).toHaveBeenCalledWith(
      "Failed to send outbound error notification email",
      expect.objectContaining({
        messageId: "out-msg-1",
        aliasId: "alias-1",
        error: "Notice SES failure",
      }),
    );
    errorSpy.mockRestore();
  });

  it("logs, notifies user, and returns hasError:true when PostalMime.parse rejects", async () => {
    const encoded = encodeStatelessSender("support@store.com");
    const parsedRecipient = parseOutboundRecipient(
      `shop+${encoded}@alice.cloakery.io`,
      "cloakery.io",
    );
    if (!parsedRecipient) throw new Error("Expected parsedRecipient");

    const parseSpy = vi
      .spyOn(PostalMime, "parse")
      .mockRejectedValueOnce(new Error("Corrupt MIME"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await processOutboundTarget({
      record: makeRecord(),
      target: activeTarget,
      parsedRecipient,
      rawEmail: Buffer.from("corrupt", "utf8"),
      emailDomain: "cloakery.io",
    });

    expect(result).toEqual({ hasError: true });
    expect(errorSpy).toHaveBeenCalledWith(
      "Failed to parse outbound email MIME",
      expect.objectContaining({
        messageId: "out-msg-1",
        error: "Corrupt MIME",
      }),
    );
    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    const [noticeBuf, dest] = vi.mocked(sendRawEmail).mock.calls[0] ?? [];
    expect(dest).toEqual(["alice.real@gmail.com"]);
    expect(noticeBuf?.toString("utf8")).toContain("Corrupt MIME");

    parseSpy.mockRestore();
    errorSpy.mockRestore();
  });
});

describe("unified email handler (outbound & mixed integration)", () => {
  const originalDomain = process.env.EMAIL_DOMAIN;
  const originalBucket = process.env.INBOUND_BUCKET;

  const makeSesEvent = (
    overrides?: Parameters<typeof makeRecord>[0],
  ): SESEvent =>
    ({
      Records: [makeRecord(overrides)],
    }) as unknown as SESEvent;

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

  it("sends outbound reply for active alias with DMARC PASS or aligned SPF PASS without bumping stats and cleans S3", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue(activeTarget);
    const encoded = encodeStatelessSender("support@store.com");
    const rawEmail = Buffer.from(
      [
        "From: Alice <alice.real@gmail.com>",
        `To: shop+${encoded}@alice.cloakery.io`,
        "Subject: Re: Support",
        "In-Reply-To: <orig@store.com>",
        "",
        "Reply body",
      ].join("\r\n"),
      "utf8",
    );
    vi.mocked(getRawEmail).mockResolvedValue(rawEmail);

    await handler(
      makeSesEvent({
        recipients: [`shop+${encoded}@alice.cloakery.io`],
        dmarcStatus: "PASS",
      }),
    );

    await handler(
      makeSesEvent({
        messageId: "out-msg-2",
        recipients: [`shop+${encoded}@alice.cloakery.io`],
        dmarcStatus: "GRAY",
        spfStatus: "PASS",
        source: "ALICE.REAL@GMAIL.COM",
      }),
    );

    expect(sendRawEmail).toHaveBeenCalledTimes(2);
    expect(incrementEmailsForwarded).not.toHaveBeenCalled();
    expect(incrementSpamBlocked).not.toHaveBeenCalled();
    expect(deleteRawEmail).toHaveBeenNthCalledWith(
      1,
      "test-inbound-bucket",
      "inbound/out-msg-1",
    );
    expect(deleteRawEmail).toHaveBeenNthCalledWith(
      2,
      "test-inbound-bucket",
      "inbound/out-msg-2",
    );
  });

  it("handles mixed inbound and outbound recipients in one SES record with one S3 read and one delete", async () => {
    vi.mocked(getInboundAliasTarget)
      .mockResolvedValueOnce({
        aliasId: "alias-in",
        userId: "user-2",
        username: "bob",
        realEmail: "bob.real@gmail.com",
        alias: "news",
        isActive: true,
      })
      .mockResolvedValueOnce(activeTarget);

    const encoded = encodeStatelessSender("support@store.com");
    const rawEmail = Buffer.from(
      "From: alice.real@gmail.com\r\nSubject: Mixed\r\n\r\nHello",
      "utf8",
    );
    vi.mocked(getRawEmail).mockResolvedValue(rawEmail);

    await handler(
      makeSesEvent({
        recipients: [
          "news@bob.cloakery.io",
          `shop+${encoded}@alice.cloakery.io`,
          `<SHOP+${encoded.toUpperCase()}@ALICE.CLOAKERY.IO>`,
        ],
      }),
    );

    expect(getRawEmail).toHaveBeenCalledTimes(1);
    expect(sendRawEmail).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sendRawEmail).mock.calls[0]?.[1]).toEqual([
      "bob.real@gmail.com",
    ]);
    expect(vi.mocked(sendRawEmail).mock.calls[1]?.[1]).toEqual([
      "support@store.com",
    ]);
    expect(incrementEmailsForwarded).toHaveBeenCalledTimes(1);
    expect(incrementEmailsForwarded).toHaveBeenCalledWith("alias-in");
    expect(deleteRawEmail).toHaveBeenCalledTimes(1);
  });

  it("drops outbound email for unknown alias without reading S3 or emailing anyone, logs, and deletes S3", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue(null);
    const encoded = encodeStatelessSender("support@store.com");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    await handler(
      makeSesEvent({
        recipients: [`missing+${encoded}@alice.cloakery.io`],
      }),
    );

    expect(warnSpy).toHaveBeenCalledWith(
      "Dropping outbound email for unknown alias",
      expect.objectContaining({
        messageId: "out-msg-1",
        username: "alice",
        alias: "missing",
      }),
    );
    warnSpy.mockRestore();

    expect(getRawEmail).not.toHaveBeenCalled();
    expect(sendRawEmail).not.toHaveBeenCalled();
    expect(deleteRawEmail).toHaveBeenCalledTimes(1);
  });

  it("blocks outbound email failing spam or virus verdict, notifies user without raw attachment, logs, and deletes S3", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue(activeTarget);
    const encoded = encodeStatelessSender("support@store.com");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    await handler(
      makeSesEvent({
        recipients: [`shop+${encoded}@alice.cloakery.io`],
        spamStatus: "FAIL",
      }),
    );

    expect(warnSpy).toHaveBeenCalledWith(
      "Dropped outbound email failing spam/virus verdict",
      expect.objectContaining({
        messageId: "out-msg-1",
        aliasId: "alias-1",
      }),
    );
    warnSpy.mockRestore();

    expect(getRawEmail).not.toHaveBeenCalled();
    expect(incrementSpamBlocked).not.toHaveBeenCalled();
    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    const [noticeBuf, dest] = vi.mocked(sendRawEmail).mock.calls[0] ?? [];
    const noticeText = noticeBuf?.toString("utf8") ?? "";
    expect(dest).toEqual(["alice.real@gmail.com"]);
    expect(noticeText).toContain("failed spam or virus checks");
    expect(noticeText).not.toContain('filename="original.eml"');
    expect(deleteRawEmail).toHaveBeenCalledTimes(1);
  });

  it("notifies user of unauthorized attempt even on paused alias and deletes S3", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      ...activeTarget,
      isActive: false,
    });
    const encoded = encodeStatelessSender("support@store.com");
    vi.mocked(getRawEmail).mockResolvedValue(
      Buffer.from("From: spoof@evil.com\r\nSubject: Spoof\r\n\r\nHi", "utf8"),
    );
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    await handler(
      makeSesEvent({
        recipients: [`shop+${encoded}@alice.cloakery.io`],
        source: "spoof@evil.com",
      }),
    );
    warnSpy.mockRestore();

    expect(incrementSpamBlocked).not.toHaveBeenCalled();
    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    const [noticeBuf, dest] = vi.mocked(sendRawEmail).mock.calls[0] ?? [];
    expect(dest).toEqual(["alice.real@gmail.com"]);
    expect(noticeBuf?.toString("utf8")).toContain(
      "Unauthorized outbound attempt blocked",
    );
    expect(deleteRawEmail).toHaveBeenCalledTimes(1);
  });

  it("retains S3 object when outbound SES delivery fails and swallows S3 delete error on success", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue(activeTarget);
    const encoded = encodeStatelessSender("support@store.com");
    vi.mocked(getRawEmail).mockResolvedValue(
      Buffer.from(
        "From: alice.real@gmail.com\r\nSubject: Test\r\n\r\nHi",
        "utf8",
      ),
    );
    vi.mocked(sendRawEmail)
      .mockRejectedValueOnce(new Error("SES fail"))
      .mockResolvedValueOnce(undefined);

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await handler(
      makeSesEvent({ recipients: [`shop+${encoded}@alice.cloakery.io`] }),
    );
    expect(deleteRawEmail).not.toHaveBeenCalled();

    vi.clearAllMocks();
    vi.mocked(getInboundAliasTarget).mockResolvedValue(activeTarget);
    vi.mocked(getRawEmail).mockResolvedValue(
      Buffer.from(
        "From: alice.real@gmail.com\r\nSubject: Test\r\n\r\nHi",
        "utf8",
      ),
    );
    vi.mocked(sendRawEmail).mockResolvedValue(undefined);
    vi.mocked(deleteRawEmail).mockRejectedValueOnce(new Error("S3 del err"));

    await expect(
      handler(
        makeSesEvent({ recipients: [`shop+${encoded}@alice.cloakery.io`] }),
      ),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith(
      "Failed to delete staged inbound email",
      expect.objectContaining({
        messageId: "out-msg-1",
        error: "S3 del err",
      }),
    );
    errorSpy.mockRestore();
  });

  it("processes multiple SES records independently and validates required env vars", async () => {
    vi.mocked(getInboundAliasTarget).mockResolvedValue(activeTarget);
    const encoded = encodeStatelessSender("support@store.com");
    vi.mocked(getRawEmail).mockResolvedValue(
      Buffer.from(
        "From: alice.real@gmail.com\r\nSubject: Multi\r\n\r\nHi",
        "utf8",
      ),
    );

    await handler({
      Records: [
        makeRecord({
          messageId: "rec-1",
          recipients: [`shop+${encoded}@alice.cloakery.io`],
        }),
        makeRecord({
          messageId: "rec-2",
          recipients: [`shop+${encoded}@alice.cloakery.io`],
        }),
      ],
    } as unknown as SESEvent);

    expect(sendRawEmail).toHaveBeenCalledTimes(2);
    expect(deleteRawEmail).toHaveBeenNthCalledWith(
      1,
      "test-inbound-bucket",
      "inbound/rec-1",
    );
    expect(deleteRawEmail).toHaveBeenNthCalledWith(
      2,
      "test-inbound-bucket",
      "inbound/rec-2",
    );

    delete process.env.EMAIL_DOMAIN;
    await expect(
      handler(
        makeSesEvent({ recipients: [`shop+${encoded}@alice.cloakery.io`] }),
      ),
    ).rejects.toThrow(
      "Missing EMAIL_DOMAIN or INBOUND_BUCKET environment variables",
    );
  });

  it("sends outbound reply normally when expiresAt is in the future", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
    const encoded = encodeStatelessSender("support@store.com");
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      ...activeTarget,
      expiresAt: new Date("2026-12-13T06:00:01.000Z"),
    });
    vi.mocked(getRawEmail).mockResolvedValue(
      Buffer.from(
        "From: alice.real@gmail.com\r\nSubject: Re: Order\r\n\r\nThanks",
        "utf8",
      ),
    );

    await handler(
      makeSesEvent({ recipients: [`shop+${encoded}@alice.cloakery.io`] }),
    );

    expect(deleteExpiredAliasesByUserId).not.toHaveBeenCalled();
    expect(sendRawEmail).toHaveBeenCalledTimes(1);
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/out-msg-1",
    );
    vi.useRealTimers();
  });

  it("silently drops outbound reply and lazy-deletes when expiresAt is in the past or equal to now", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
    const encoded = encodeStatelessSender("support@store.com");

    for (const expiresAt of [
      new Date("2026-12-13T05:59:59.000Z"),
      new Date("2026-12-13T06:00:00.000Z"),
    ]) {
      vi.clearAllMocks();
      vi.mocked(getInboundAliasTarget).mockResolvedValue({
        ...activeTarget,
        expiresAt,
      });

      await handler(
        makeSesEvent({ recipients: [`shop+${encoded}@alice.cloakery.io`] }),
      );

      expect(deleteExpiredAliasesByUserId).toHaveBeenCalledWith("user-1");
      expect(getRawEmail).not.toHaveBeenCalled();
      expect(sendRawEmail).not.toHaveBeenCalled();
      expect(deleteRawEmail).toHaveBeenCalledWith(
        "test-inbound-bucket",
        "inbound/out-msg-1",
      );
    }
    vi.useRealTimers();
  });

  it("still drops outbound reply silently and cleans up S3 when lazy-deletion rejects", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
    const encoded = encodeStatelessSender("support@store.com");
    vi.mocked(getInboundAliasTarget).mockResolvedValue({
      ...activeTarget,
      expiresAt: new Date("2026-12-13T05:00:00.000Z"),
    });
    vi.mocked(deleteExpiredAliasesByUserId).mockRejectedValueOnce(
      new Error("DB error"),
    );

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      handler(
        makeSesEvent({ recipients: [`shop+${encoded}@alice.cloakery.io`] }),
      ),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith(
      "Failed to lazy-delete expired aliases during email processing",
      expect.objectContaining({
        userId: "user-1",
        aliasId: "alias-1",
        error: "DB error",
      }),
    );
    errorSpy.mockRestore();

    expect(sendRawEmail).not.toHaveBeenCalled();
    expect(deleteRawEmail).toHaveBeenCalledWith(
      "test-inbound-bucket",
      "inbound/out-msg-1",
    );
    vi.useRealTimers();
  });
});
