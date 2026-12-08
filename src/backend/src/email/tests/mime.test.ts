import { describe, expect, it } from "vitest";
import {
  buildFallbackDiagnosticEmail,
  buildOutboundErrorEmail,
  MAX_FALLBACK_RAW_BYTES,
  rewriteEmailHeaders,
  rewriteOutboundEmailHeaders,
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

describe("rewriteOutboundEmailHeaders", () => {
  it("sets From, To, and fresh Message-ID, keeps only allowlisted headers, strips privacy/routing headers, and preserves body", () => {
    const rawBody = [
      "--out-bound",
      'Content-Type: text/plain; charset="utf-8"',
      "",
      "Thanks for the update!",
      "--out-bound",
      "Content-Type: application/octet-stream",
      "Content-Transfer-Encoding: base64",
      "",
      "AQIDBA==",
      "--out-bound--",
      "",
    ].join("\r\n");

    const rawEmail = Buffer.from(
      [
        "Return-Path: <alice.real@gmail.com>",
        "Received: from mail-sor-f41.google.com (192.0.2.1) by mx.example.com",
        "  with ESMTPS id xyz123",
        "X-Received: by 2002:a05:6000:: with SMTP",
        "Authentication-Results: mx.google.com; dkim=pass",
        "Received-SPF: pass",
        "ARC-Seal: i=1; a=rsa-sha256; t=123",
        "ARC-Message-Signature: i=1; a=rsa-sha256; b=abc",
        "ARC-Authentication-Results: i=1; mx.google.com",
        "DKIM-Signature: v=1; a=rsa-sha256; d=gmail.com; b=sig==",
        "DomainKey-Signature: a=rsa-sha1; b=legacy==",
        "X-SES-Receipt: internal",
        "X-Google-DKIM-Signature: v=1; b=goog==",
        "X-Gm-Message-State: AOJu0Oxyz",
        "X-MS-Exchange-Organization-AuthAs: Internal",
        "X-Originating-IP: [203.0.113.5]",
        "X-Mailer: Apple Mail (2.3774)",
        "User-Agent: Mozilla/5.0",
        "Disposition-Notification-To: alice.real@gmail.com",
        "Return-Receipt-To: alice.real@gmail.com",
        "Delivered-To: alice.real@gmail.com",
        "X-Custom-Header: leak-me-not",
        "Sender: alice.real@gmail.com",
        'From: "Alice Real" <alice.real@gmail.com>',
        "Reply-To: alice.real@gmail.com",
        "To: shopping+mvsxizlpmu@alice.cloakery.io",
        "Cc: extra@example.com",
        "Bcc: secret@example.com",
        "Resent-From: alice.real@gmail.com",
        "Message-ID: <CABc123@mail.gmail.com>",
        "Subject: Re: Order Confirmation",
        "Date: Tue, 8 Dec 2026 10:00:00 +0000",
        "MIME-Version: 1.0",
        "In-Reply-To: <orig-1@store.com>",
        "References: <root@store.com>",
        "  <orig-1@store.com>",
        "Content-Language: en-US",
        'Content-Type: multipart/mixed; boundary="out-bound"',
        "",
        rawBody,
      ].join("\r\n"),
      "utf8",
    );

    const out = rewriteOutboundEmailHeaders(rawEmail, {
      from: "shopping@alice.cloakery.io",
      to: "support@store.com",
    }).toString("utf8");

    const [headerSection = ""] = out.split("\r\n\r\n");

    expect(headerSection).toContain("From: shopping@alice.cloakery.io");
    expect(headerSection).toContain("To: support@store.com");
    expect(headerSection).toMatch(
      /Message-ID: <[0-9a-f]{32}@alice\.cloakery\.io>/,
    );
    expect(headerSection).toContain("Subject: Re: Order Confirmation");
    expect(headerSection).toContain("Date: Tue, 8 Dec 2026 10:00:00 +0000");
    expect(headerSection).toContain("MIME-Version: 1.0");
    expect(headerSection).toContain("In-Reply-To: <orig-1@store.com>");
    expect(headerSection).toContain(
      "References: <root@store.com>\r\n  <orig-1@store.com>",
    );
    expect(headerSection).toContain("Content-Language: en-US");
    expect(headerSection).toContain(
      'Content-Type: multipart/mixed; boundary="out-bound"',
    );

    for (const leaked of [
      "alice.real@gmail.com",
      "Alice Real",
      "mail.gmail.com",
      "mvsxizlpmu",
    ]) {
      expect(headerSection).not.toContain(leaked);
    }

    for (const strippedHeader of [
      "Return-Path",
      "Received",
      "X-Received",
      "Authentication-Results",
      "Received-SPF",
      "ARC-Seal",
      "ARC-Message-Signature",
      "ARC-Authentication-Results",
      "DKIM-Signature",
      "DomainKey-Signature",
      "X-SES-Receipt",
      "X-Google-DKIM-Signature",
      "X-Gm-Message-State",
      "X-MS-Exchange-Organization-AuthAs",
      "X-Originating-IP",
      "X-Mailer",
      "User-Agent",
      "Disposition-Notification-To",
      "Return-Receipt-To",
      "Delivered-To",
      "X-Custom-Header",
      "Sender",
      "Reply-To",
      "Cc",
      "Bcc",
      "Resent-From",
    ]) {
      expect(headerSection).not.toMatch(
        new RegExp(`^${strippedHeader}:`, "mi"),
      );
    }

    expect(out.endsWith(`\r\n\r\n${rawBody}`)).toBe(true);
  });

  it("handles LF-only emails without corrupting binary body bytes", () => {
    const rawEmail = Buffer.concat([
      Buffer.from(
        "From: u@ex.com\nSubject: Binary\nX-Secret: drop\n\n",
        "utf8",
      ),
      Buffer.from([0x00, 0x01, 0xfe, 0xff, 0x0a, 0x48, 0x69]),
    ]);

    const out = rewriteOutboundEmailHeaders(rawEmail, {
      from: "shop@alice.cloakery.io",
      to: "dest@example.com",
      messageId: "<fixed@alice.cloakery.io>",
    });

    const sepIdx = out.indexOf(Buffer.from("\r\n\r\n"));
    expect(sepIdx).toBeGreaterThan(0);
    const headerText = out.subarray(0, sepIdx).toString("utf8");
    expect(headerText).toContain("Subject: Binary");
    expect(headerText).not.toContain("X-Secret");
    expect(out.subarray(sepIdx + 4)).toEqual(
      Buffer.from([0x00, 0x01, 0xfe, 0xff, 0x0a, 0x48, 0x69]),
    );
  });

  it("handles header-only buffers and mixed-case allowlisted headers", () => {
    const rawEmail = Buffer.from(
      "iN-rEpLy-To: <m1@ex.com>\r\ncOnTeNt-TyPe: text/plain\r\nX-Leak: no",
      "utf8",
    );

    const out = rewriteOutboundEmailHeaders(rawEmail, {
      from: "shop@alice.cloakery.io",
      to: "dest@example.com",
      messageId: "<msg@alice.cloakery.io>",
    }).toString("utf8");

    expect(out).toBe(
      [
        "From: shop@alice.cloakery.io",
        "To: dest@example.com",
        "Message-ID: <msg@alice.cloakery.io>",
        "iN-rEpLy-To: <m1@ex.com>",
        "cOnTeNt-TyPe: text/plain",
        "",
        "",
      ].join("\r\n"),
    );
  });

  it("sanitizes CR/LF/NUL injection in from, to, and messageId", () => {
    const rawEmail = Buffer.from("Subject: Hi\r\n\r\nBody", "utf8");
    const out = rewriteOutboundEmailHeaders(rawEmail, {
      from: "shop@alice.cloakery.io\r\nBcc: evil@x.com",
      to: "dest@example.com\nCc: evil2@x.com",
      messageId: "<id@alice.cloakery.io>\r\nX-Evil: 1",
    }).toString("utf8");

    const headerSection = out.split("\r\n\r\n")[0] ?? "";
    expect(headerSection).not.toMatch(/\r\nBcc:/i);
    expect(headerSection).not.toMatch(/\r\nCc:/i);
    expect(headerSection).not.toMatch(/\r\nX-Evil:/i);
  });
});

describe("buildOutboundErrorEmail", () => {
  it("builds a plain-text notification email with all provided metadata", () => {
    const out = buildOutboundErrorEmail({
      from: "shopping@alice.cloakery.io",
      to: "alice.real@gmail.com",
      title: "Unauthorized outbound attempt blocked",
      originalSubject: "Reset Password",
      targetRecipient: "vendor@example.com",
      attemptedSender: "attacker@evil.com",
      errorReason: "Sender does not match registered email",
    }).toString("utf8");

    expect(out).toContain("From: shopping@alice.cloakery.io");
    expect(out).toContain("To: alice.real@gmail.com");
    expect(out).toContain(
      "Subject: [Cloakery] Unauthorized outbound attempt blocked: Reset Password",
    );
    expect(out).toContain('Content-Type: text/plain; charset="utf-8"');
    expect(out).toContain("Alias: shopping@alice.cloakery.io");
    expect(out).toContain("Attempted Sender: attacker@evil.com");
    expect(out).toContain("Target Recipient: vendor@example.com");
    expect(out).toContain("Original Subject: Reset Password");
    expect(out).toContain("Reason: Sender does not match registered email");
    expect(out).not.toContain('filename="original.eml"');
  });

  it("defaults title and undefined originalSubject and sanitizes CR/LF/NUL injection", () => {
    const out = buildOutboundErrorEmail({
      from: "shop@alice.cloakery.io\r\nBcc: evil@x.com",
      to: "alice@example.com\nCc: evil2@x.com",
      originalSubject: undefined,
      targetRecipient: "dest@example.com\r\nX-Inject: 1",
      attemptedSender: "bad@example.com\0\r\nX-Inject2: 2",
      errorReason: "Failed\r\nX-Evil: bad",
    }).toString("utf8");

    const headerSection = out.split("\r\n\r\n")[0] ?? "";
    expect(headerSection).toContain(
      "Subject: [Cloakery] Outbound delivery failed: (no subject)",
    );
    expect(headerSection).not.toMatch(/\r\nBcc:/i);
    expect(headerSection).not.toMatch(/\r\nCc:/i);
    expect(out).not.toMatch(/\r\nX-Inject:/i);
    expect(out).not.toMatch(/\r\nX-Inject2:/i);
    expect(out).not.toMatch(/\r\nX-Evil:/i);
  });
});
