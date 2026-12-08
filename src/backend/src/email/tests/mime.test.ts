import { describe, expect, it } from "vitest";
import {
  buildFallbackDiagnosticEmail,
  MAX_FALLBACK_RAW_BYTES,
  rewriteEmailHeaders,
} from "../mime.js";

describe("rewriteEmailHeaders", () => {
  it("rewrites From and Reply-To, strips conflicting headers, and preserves CRLF multipart body byte-for-byte", () => {
    const rawBody = [
      "--bound123",
      'Content-Type: text/plain; charset="utf-8"',
      "",
      "Hello plain text!",
      "--bound123",
      "Content-Type: application/octet-stream",
      "Content-Transfer-Encoding: base64",
      "",
      "AQIDBA==",
      "--bound123--",
      "",
    ].join("\r\n");

    const rawEmail = Buffer.from(
      [
        "Return-Path: <bounce@sender.com>",
        "DKIM-Signature: v=1; a=rsa-sha256; d=sender.com;",
        "  b=abcdef==",
        "X-SES-Spam-Verdict: PASS",
        "Sender: mailer@sender.com",
        "From: Original Sender <orig@sender.com>",
        "Reply-To: orig-reply@sender.com",
        "To: shopping@alice.cloakery.io",
        "Subject: Order Confirmation",
        'Content-Type: multipart/mixed; boundary="bound123"',
        "",
        rawBody,
      ].join("\r\n"),
      "utf8",
    );

    const rewritten = rewriteEmailHeaders(rawEmail, {
      from: '"Original Sender (orig@sender.com)" <shopping@alice.cloakery.io>',
      replyTo: "shopping+s_orig=40sender=2ecom@alice.cloakery.io",
    }).toString("utf8");

    expect(rewritten).toContain(
      'From: "Original Sender (orig@sender.com)" <shopping@alice.cloakery.io>',
    );
    expect(rewritten).toContain(
      "Reply-To: shopping+s_orig=40sender=2ecom@alice.cloakery.io",
    );
    expect(rewritten).toContain("To: shopping@alice.cloakery.io");
    expect(rewritten).toContain("Subject: Order Confirmation");
    expect(rewritten).not.toContain("Return-Path:");
    expect(rewritten).not.toContain("DKIM-Signature:");
    expect(rewritten).not.toContain("b=abcdef==");
    expect(rewritten).not.toContain("X-SES-Spam-Verdict:");
    expect(rewritten).not.toContain("Sender: mailer@sender.com");
    expect(rewritten).not.toContain("Reply-To: orig-reply@sender.com");
    expect(rewritten.endsWith(`\r\n\r\n${rawBody}`)).toBe(true);
  });

  it("handles LF-only emails without corrupting binary body bytes", () => {
    const rawEmail = Buffer.concat([
      Buffer.from("From: a@b.com\nSubject: Test\n\n", "utf8"),
      Buffer.from([0x00, 0x01, 0xfe, 0xff, 0x0a, 0x48, 0x69]),
    ]);

    const out = rewriteEmailHeaders(rawEmail, {
      from: '"a@b.com" <shop@alice.cloakery.io>',
      replyTo: "shop+s_a=40b=2ecom@alice.cloakery.io",
    });

    const sepIdx = out.indexOf(Buffer.from("\r\n\r\n"));
    expect(sepIdx).toBeGreaterThan(0);
    expect(out.subarray(sepIdx + 4)).toEqual(
      Buffer.from([0x00, 0x01, 0xfe, 0xff, 0x0a, 0x48, 0x69]),
    );
  });

  it("handles header-only buffers without a body separator", () => {
    const headerOnly = Buffer.from(
      "From: orig@sender.com\r\nSubject: No Body",
      "utf8",
    );
    const out = rewriteEmailHeaders(headerOnly, {
      from: '"orig@sender.com" <shop+abc@alice.cloakery.io>',
      replyTo: "shop+abc@alice.cloakery.io",
    }).toString("utf8");

    expect(out).toBe(
      'From: "orig@sender.com" <shop+abc@alice.cloakery.io>\r\nReply-To: shop+abc@alice.cloakery.io\r\nSubject: No Body\r\n\r\n',
    );
  });

  it("strips folded From/Reply-To and mixed-case DKIM/DomainKey/X-SES headers while preserving folded Subject/Content-Type", () => {
    const rawEmail = Buffer.from(
      [
        "From: Multi",
        "  Line <orig@sender.com>",
        "Reply-To: One <r1@sender.com>,",
        "\tTwo <r2@sender.com>",
        "dKiM-sIgNaTuRe: v=1; a=rsa-sha256;",
        "  b=signature==",
        "DomainKey-Signature: a=rsa-sha1; b=legacy==",
        "x-ses-receipt: internal-data",
        "Subject: Folded",
        "  Subject Line",
        "Content-Type: multipart/mixed;",
        '\tboundary="b1"',
        "",
        "Body",
      ].join("\r\n"),
      "utf8",
    );

    const out = rewriteEmailHeaders(rawEmail, {
      from: '"orig@sender.com" <shop+abc@alice.cloakery.io>',
      replyTo: "shop+abc@alice.cloakery.io",
    }).toString("utf8");

    expect(out).not.toContain("Multi");
    expect(out).not.toContain("r1@sender.com");
    expect(out).not.toContain("r2@sender.com");
    expect(out).not.toContain("dKiM-sIgNaTuRe");
    expect(out).not.toContain("b=signature==");
    expect(out).not.toContain("DomainKey-Signature");
    expect(out).not.toContain("x-ses-receipt");
    expect(out).toContain("Subject: Folded\r\n  Subject Line");
    expect(out).toContain('Content-Type: multipart/mixed;\r\n\tboundary="b1"');
    expect(out.endsWith("\r\n\r\nBody")).toBe(true);
  });
});

describe("buildFallbackDiagnosticEmail", () => {
  it("builds a multipart/mixed email with original.eml attached in base64", () => {
    const rawEmail = Buffer.from("Subject: Broken\r\n\r\nRaw content", "utf8");
    const fallback = buildFallbackDiagnosticEmail({
      from: "shopping@alice.cloakery.io",
      to: "alice@example.com",
      originalSubject: "Broken",
      originalSender: "sender@example.com",
      errorReason: "Parse failed",
      rawEmail,
    }).toString("utf8");

    expect(fallback).toContain("From: shopping@alice.cloakery.io");
    expect(fallback).toContain("To: alice@example.com");
    expect(fallback).toContain("Subject: [Cloakery] Delivery fallback: Broken");
    expect(fallback).toContain(
      'Content-Type: message/rfc822; name="original.eml"',
    );
    expect(fallback).toContain("Error: Parse failed");
    expect(fallback).toContain(rawEmail.toString("base64"));
  });

  it("omits attachment and includes notice when rawEmail exceeds MAX_FALLBACK_RAW_BYTES", () => {
    const huge = Buffer.alloc(MAX_FALLBACK_RAW_BYTES + 1, 0x61);
    const fallback = buildFallbackDiagnosticEmail({
      from: "shopping@alice.cloakery.io",
      to: "alice@example.com",
      errorReason: "Too large",
      rawEmail: huge,
    }).toString("utf8");

    expect(fallback).not.toContain('filename="original.eml"');
    expect(fallback).toContain("exceeds the");
  });

  it("defaults undefined originalSubject to (no subject) and strips CR/LF injection in fallback headers", () => {
    const rawEmail = Buffer.from("Body", "utf8");
    const fallback = buildFallbackDiagnosticEmail({
      from: "shop@alice.cloakery.io\r\nBcc: evil@attacker.com",
      to: "alice@example.com\nCc: evil2@attacker.com",
      originalSubject: undefined,
      originalSender: "sender@example.com\r\nX-Injected: bad",
      errorReason: "Boom\r\nX-Evil: header",
      rawEmail,
    }).toString("utf8");

    const headerSection = fallback.split("\r\n\r\n")[0] ?? "";
    expect(headerSection).toContain(
      "From: shop@alice.cloakery.io Bcc: evil@attacker.com",
    );
    expect(headerSection).toContain(
      "To: alice@example.com Cc: evil2@attacker.com",
    );
    expect(headerSection).toContain(
      "Subject: [Cloakery] Delivery fallback: (no subject)",
    );
    expect(headerSection).not.toMatch(/\r\nBcc:/i);
    expect(headerSection).not.toMatch(/\r\nCc:/i);
    expect(headerSection).not.toMatch(/\r\nX-Injected:/i);
    expect(headerSection).not.toMatch(/\r\nX-Evil:/i);
  });
});
