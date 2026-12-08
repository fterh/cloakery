import { describe, expect, it } from "vitest";
import {
  decodeStatelessSender,
  encodeReplyTo,
  encodeStatelessSender,
  formatForwardFrom,
  MAX_LOCAL_PART_LENGTH,
  parseInboundRecipient,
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
