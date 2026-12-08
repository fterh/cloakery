import { describe, expect, it } from "vitest";
import {
  decodeStatelessSender,
  encodeReplyTo,
  encodeStatelessSender,
  formatForwardFrom,
  isSameEmailAddress,
  MAX_LOCAL_PART_LENGTH,
  normalizeEmailAddress,
  parseInboundRecipient,
  parseOutboundRecipient,
} from "../address.js";

describe("parseInboundRecipient", () => {
  it("parses a valid recipient for the configured domain", () => {
    expect(
      parseInboundRecipient("shopping@alice.cloakery.io", "cloakery.io"),
    ).toEqual({
      alias: "shopping",
      username: "alice",
    });
  });

  it("normalizes uppercase characters and surrounding angle brackets", () => {
    expect(
      parseInboundRecipient("<Shopping-1@Alice.Cloakery.IO>", "Cloakery.io"),
    ).toEqual({
      alias: "shopping-1",
      username: "alice",
    });
  });

  it("isolates prod from dev subdomains by rejecting multi-label subdomains", () => {
    expect(
      parseInboundRecipient("shopping@alice.dev.cloakery.io", "cloakery.io"),
    ).toBeNull();
    expect(
      parseInboundRecipient(
        "shopping@alice.dev.cloakery.io",
        "dev.cloakery.io",
      ),
    ).toEqual({
      alias: "shopping",
      username: "alice",
    });
  });

  it("rejects recipients containing '+' (reserved for Phase 6 outbound replies)", () => {
    expect(
      parseInboundRecipient(
        "shopping+mvsxizlpmu@alice.cloakery.io",
        "cloakery.io",
      ),
    ).toBeNull();
  });

  it("rejects invalid aliases, root domain emails, and unrelated domains", () => {
    expect(
      parseInboundRecipient("-bad@alice.cloakery.io", "cloakery.io"),
    ).toBeNull();
    expect(
      parseInboundRecipient("bad..alias@alice.cloakery.io", "cloakery.io"),
    ).toBeNull();
    expect(
      parseInboundRecipient("support@cloakery.io", "cloakery.io"),
    ).toBeNull();
    expect(
      parseInboundRecipient("shopping@alice.other.com", "cloakery.io"),
    ).toBeNull();
    expect(parseInboundRecipient("not-an-email", "cloakery.io")).toBeNull();
  });
});

describe("stateless sender encoding", () => {
  it("round-trips emails case-insensitively as unpadded lowercase base32 without '=' or '.'", () => {
    const encoded = encodeStatelessSender("Alice.Smith+News@Example.COM");
    expect(encoded).toMatch(/^[a-z2-7]+$/);
    expect(encoded).not.toContain("=");
    expect(encoded).not.toContain(".");
    expect(decodeStatelessSender(encoded)).toBe("alice.smith+news@example.com");
    expect(decodeStatelessSender(encoded.toUpperCase())).toBe(
      "alice.smith+news@example.com",
    );

    const gmailEncoded = encodeStatelessSender("francistaypia@gmail.com");
    expect(gmailEncoded).toMatch(/^[a-z2-7]+$/);
    expect(decodeStatelessSender(gmailEncoded)).toBe("francistaypia@gmail.com");
  });

  it("throws on invalid characters or invalid base32 lengths", () => {
    expect(() => decodeStatelessSender("")).toThrow(
      "Invalid stateless sender encoding",
    );
    expect(() => decodeStatelessSender("a")).toThrow(
      "Invalid stateless sender encoding",
    );
    expect(() => decodeStatelessSender("bad=zz")).toThrow(
      "Invalid stateless sender encoding",
    );
    expect(() => decodeStatelessSender("invalid1")).toThrow(
      "Invalid stateless sender encoding",
    );
  });
});

describe("encodeReplyTo", () => {
  it("marks exceedsLocalPartLimit false when total local-part is <= 64 characters", () => {
    const replyTo = encodeReplyTo({
      alias: "shop",
      username: "alice",
      emailDomain: "cloakery.io",
      senderEmail: "hi@ex.com",
    });

    const expectedEncoded = encodeStatelessSender("hi@ex.com");
    expect(replyTo).toEqual({
      address: `shop+${expectedEncoded}@alice.cloakery.io`,
      exceedsLocalPartLimit: false,
    });
    expect(replyTo.address.split("@")[0]?.length).toBeLessThanOrEqual(
      MAX_LOCAL_PART_LENGTH,
    );
    expect(replyTo.address).not.toContain("=");
  });

  it("still encodes statelessly and marks exceedsLocalPartLimit true when local-part exceeds 64 characters", () => {
    const longSender =
      "very.long.sender.address@some-long-corporate-domain.example.com";
    const replyTo = encodeReplyTo({
      alias: "shopping-orders",
      username: "alice",
      emailDomain: "cloakery.io",
      senderEmail: longSender,
    });

    const expectedEncoded = encodeStatelessSender(longSender);
    expect(replyTo).toEqual({
      address: `shopping-orders+${expectedEncoded}@alice.cloakery.io`,
      exceedsLocalPartLimit: true,
    });
    expect(replyTo.address.split("@")[0]?.length).toBeGreaterThan(
      MAX_LOCAL_PART_LENGTH,
    );
  });

  it("marks exceedsLocalPartLimit true for long aliases without truncating", () => {
    const longAlias = "a".repeat(50);
    const replyTo = encodeReplyTo({
      alias: longAlias,
      username: "alice",
      emailDomain: "cloakery.io",
      senderEmail: "sender@example.com",
    });

    const expectedEncoded = encodeStatelessSender("sender@example.com");
    expect(replyTo).toEqual({
      address: `${longAlias}+${expectedEncoded}@alice.cloakery.io`,
      exceedsLocalPartLimit: true,
    });
  });
});

describe("formatForwardFrom", () => {
  it("formats name and sender email cleanly", () => {
    expect(
      formatForwardFrom(
        { name: "Alice Smith", address: "alice@example.com" },
        "bounce@example.com",
        "shopping@bob.cloakery.io",
      ),
    ).toBe('"Alice Smith (alice@example.com)" <shopping@bob.cloakery.io>');
  });

  it("avoids duplicating sender email when name equals address", () => {
    expect(
      formatForwardFrom(
        { name: "alice@example.com", address: "alice@example.com" },
        "bounce@example.com",
        "shopping@bob.cloakery.io",
      ),
    ).toBe('"alice@example.com" <shopping@bob.cloakery.io>');
  });

  it("escapes quotes and backslashes in display names and falls back to 'unknown'", () => {
    expect(
      formatForwardFrom(
        { name: 'O\'Brien "The Boss" \\ Co', address: "boss@example.com" },
        "bounce@example.com",
        "shop@bob.cloakery.io",
      ),
    ).toBe(
      '"O\'Brien \\"The Boss\\" \\\\ Co (boss@example.com)" <shop@bob.cloakery.io>',
    );

    expect(formatForwardFrom(undefined, "", "shop@bob.cloakery.io")).toBe(
      '"unknown" <shop@bob.cloakery.io>',
    );
  });

  it("sanitizes CR/LF header injection attempts and RFC 2047 encodes non-ASCII names", () => {
    const sanitized = formatForwardFrom(
      { name: "Mallory\r\nBcc: evil@attacker.com", address: "m@example.com" },
      "m@example.com",
      "shop@bob.cloakery.io",
    );
    expect(sanitized).not.toMatch(/[\r\n]/);
    expect(sanitized).toBe(
      '"Mallory Bcc: evil@attacker.com (m@example.com)" <shop@bob.cloakery.io>',
    );

    const unicode = formatForwardFrom(
      { name: "José", address: "jose@example.com" },
      "jose@example.com",
      "shop@bob.cloakery.io",
    );
    expect(unicode).toMatch(/^=\?UTF-8\?B\?.+\?= <shop@bob\.cloakery\.io>$/);
  });
});

describe("normalizeEmailAddress and isSameEmailAddress", () => {
  it("normalizes angle brackets, whitespace, and case", () => {
    expect(normalizeEmailAddress("  <Alice.Smith@Example.COM> ")).toBe(
      "alice.smith@example.com",
    );
    expect(
      isSameEmailAddress(" <Alice@Example.COM> ", "alice@example.com"),
    ).toBe(true);
    expect(isSameEmailAddress("alice@example.com", "bob@example.com")).toBe(
      false,
    );
    expect(isSameEmailAddress("", "alice@example.com")).toBe(false);
    expect(isSameEmailAddress(undefined, "alice@example.com")).toBe(false);
  });
});

describe("parseOutboundRecipient", () => {
  it("parses and decodes a valid outbound reply address", () => {
    const encoded = encodeStatelessSender("support@store.com");
    expect(
      parseOutboundRecipient(
        `shopping+${encoded}@alice.cloakery.io`,
        "cloakery.io",
      ),
    ).toEqual({
      ok: true,
      alias: "shopping",
      username: "alice",
      recipientEmail: "support@store.com",
      rawEncoded: encoded,
    });
  });

  it("normalizes uppercase characters, angle brackets, and leading-dot domain", () => {
    const encoded = encodeStatelessSender("Billing@Vendor.COM");
    expect(
      parseOutboundRecipient(
        ` <Shopping-1+${encoded.toUpperCase()}@Alice.Cloakery.IO> `,
        ".Cloakery.io",
      ),
    ).toEqual({
      ok: true,
      alias: "shopping-1",
      username: "alice",
      recipientEmail: "billing@vendor.com",
      rawEncoded: encoded,
    });
  });

  it("round-trips decoded recipient emails containing '+' subaddressing and subdomains", () => {
    const encoded = encodeStatelessSender("alice+billing@mail.sub.example.com");
    expect(
      parseOutboundRecipient(`shop+${encoded}@bob.cloakery.io`, "cloakery.io"),
    ).toEqual({
      ok: true,
      alias: "shop",
      username: "bob",
      recipientEmail: "alice+billing@mail.sub.example.com",
      rawEncoded: encoded,
    });
  });

  it("allows Cloakery-to-Cloakery delivery to a different plain alias", () => {
    const sameUserOtherAlias = encodeStatelessSender("other@alice.cloakery.io");
    expect(
      parseOutboundRecipient(
        `shop+${sameUserOtherAlias}@alice.cloakery.io`,
        "cloakery.io",
      ),
    ).toEqual({
      ok: true,
      alias: "shop",
      username: "alice",
      recipientEmail: "other@alice.cloakery.io",
      rawEncoded: sameUserOtherAlias,
    });

    const otherUserAlias = encodeStatelessSender("news@bob.cloakery.io");
    expect(
      parseOutboundRecipient(
        `shop+${otherUserAlias}@alice.cloakery.io`,
        "cloakery.io",
      ),
    ).toEqual({
      ok: true,
      alias: "shop",
      username: "alice",
      recipientEmail: "news@bob.cloakery.io",
      rawEncoded: otherUserAlias,
    });
  });

  it("isolates prod from dev subdomains", () => {
    const encoded = encodeStatelessSender("friend@example.com");
    expect(
      parseOutboundRecipient(
        `shop+${encoded}@alice.dev.cloakery.io`,
        "cloakery.io",
      ),
    ).toBeNull();
    expect(
      parseOutboundRecipient(
        `shop+${encoded}@alice.dev.cloakery.io`,
        "dev.cloakery.io",
      ),
    ).toEqual({
      ok: true,
      alias: "shop",
      username: "alice",
      recipientEmail: "friend@example.com",
      rawEncoded: encoded,
    });
  });

  it("decodes statelessly without truncation when local-part exceeds 64 chars and supports 1-char alias/username", () => {
    const longEmail =
      "very.long.sender.address@some-long-corporate-domain.example.com";
    const encoded = encodeStatelessSender(longEmail);
    const localPart = `a+${encoded}`;
    expect(localPart.length).toBeGreaterThan(MAX_LOCAL_PART_LENGTH);

    expect(
      parseOutboundRecipient(`${localPart}@u.cloakery.io`, "cloakery.io"),
    ).toEqual({
      ok: true,
      alias: "a",
      username: "u",
      recipientEmail: longEmail,
      rawEncoded: encoded,
    });
  });

  it("returns null for plain inbound addresses, invalid aliases/usernames, root domains, and unrelated domains", () => {
    const encoded = encodeStatelessSender("a@b.com");
    expect(
      parseOutboundRecipient("shopping@alice.cloakery.io", "cloakery.io"),
    ).toBeNull();
    expect(
      parseOutboundRecipient(`+${encoded}@alice.cloakery.io`, "cloakery.io"),
    ).toBeNull();
    expect(
      parseOutboundRecipient(
        `-bad+${encoded}@alice.cloakery.io`,
        "cloakery.io",
      ),
    ).toBeNull();
    expect(
      parseOutboundRecipient(`shop+${encoded}@-bad.cloakery.io`, "cloakery.io"),
    ).toBeNull();
    expect(
      parseOutboundRecipient(`shop+${encoded}@cloakery.io`, "cloakery.io"),
    ).toBeNull();
    expect(
      parseOutboundRecipient(`shop+${encoded}@alice.other.com`, "cloakery.io"),
    ).toBeNull();
    expect(parseOutboundRecipient("not-an-email", "cloakery.io")).toBeNull();
  });

  it("returns ok:false error details for malformed payloads and self-loops", () => {
    expect(
      parseOutboundRecipient("shop+@alice.cloakery.io", "cloakery.io"),
    ).toEqual({
      ok: false,
      alias: "shop",
      username: "alice",
      rawEncoded: "",
      errorReason: "Missing encoded recipient in reply address",
    });

    const encoded = encodeStatelessSender("a@b.com");
    expect(
      parseOutboundRecipient(
        `shop+${encoded}+extra@alice.cloakery.io`,
        "cloakery.io",
      ),
    ).toEqual({
      ok: false,
      alias: "shop",
      username: "alice",
      rawEncoded: `${encoded}+extra`,
      errorReason: "Invalid reply address format: multiple '+' separators",
    });

    for (const bad of ["a", "bad=zz", "invalid1", "089"]) {
      expect(
        parseOutboundRecipient(`shop+${bad}@alice.cloakery.io`, "cloakery.io"),
      ).toEqual({
        ok: false,
        alias: "shop",
        username: "alice",
        rawEncoded: bad,
        errorReason: "Invalid encoded recipient in reply address",
      });
    }

    const nonEmail = encodeStatelessSender("not-an-email\r\nBcc: evil@x.com");
    expect(
      parseOutboundRecipient(
        `shop+${nonEmail}@alice.cloakery.io`,
        "cloakery.io",
      ),
    ).toEqual({
      ok: false,
      alias: "shop",
      username: "alice",
      rawEncoded: nonEmail,
      errorReason: "Decoded recipient is not a valid email address",
    });

    const selfAlias = encodeStatelessSender("shop@alice.cloakery.io");
    expect(
      parseOutboundRecipient(
        `shop+${selfAlias}@alice.cloakery.io`,
        "cloakery.io",
      ),
    ).toEqual({
      ok: false,
      alias: "shop",
      username: "alice",
      rawEncoded: selfAlias,
      errorReason: "Cannot send an outbound email to the same alias",
    });

    const encodedLoop = encodeStatelessSender(
      `other+${encoded}@bob.cloakery.io`,
    );
    expect(
      parseOutboundRecipient(
        `shop+${encodedLoop}@alice.cloakery.io`,
        "cloakery.io",
      ),
    ).toEqual({
      ok: false,
      alias: "shop",
      username: "alice",
      rawEncoded: encodedLoop,
      errorReason:
        "Cannot send an outbound email to another encoded reply address",
    });
  });
});
