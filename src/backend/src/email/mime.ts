import { randomBytes } from "node:crypto";
import { sanitizeHeaderValue } from "./address.js";

export const MAX_FALLBACK_RAW_BYTES = 29 * 1024 * 1024;

const STRIPPED_HEADERS = new Set([
  "from",
  "reply-to",
  "return-path",
  "sender",
  "dkim-signature",
  "domainkey-signature",
]);

const OUTBOUND_ALLOWED_HEADERS = new Set([
  "subject",
  "date",
  "mime-version",
  "content-type",
  "content-transfer-encoding",
  "content-disposition",
  "content-language",
  "content-description",
  "in-reply-to",
  "references",
  "thread-topic",
  "thread-index",
  "importance",
  "priority",
  "x-priority",
]);

const CRLF_SEP = Buffer.from("\r\n\r\n");
const LF_SEP = Buffer.from("\n\n");

const splitHeaderAndBody = (
  rawEmail: Buffer,
): { headerBytes: Buffer; bodyBytes: Buffer } => {
  const crlfIdx = rawEmail.indexOf(CRLF_SEP);
  const lfIdx = rawEmail.indexOf(LF_SEP);

  if (crlfIdx !== -1 && (lfIdx === -1 || crlfIdx <= lfIdx)) {
    return {
      headerBytes: rawEmail.subarray(0, crlfIdx),
      bodyBytes: rawEmail.subarray(crlfIdx + CRLF_SEP.length),
    };
  }

  if (lfIdx !== -1) {
    return {
      headerBytes: rawEmail.subarray(0, lfIdx),
      bodyBytes: rawEmail.subarray(lfIdx + LF_SEP.length),
    };
  }

  return {
    headerBytes: rawEmail,
    bodyBytes: Buffer.alloc(0),
  };
};

const unfoldHeaders = (headerText: string): string[] => {
  const lines = headerText.split(/\r?\n/);
  const headers: string[] = [];

  for (const line of lines) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && headers.length > 0) {
      const lastIndex = headers.length - 1;
      headers[lastIndex] = `${headers[lastIndex]}\r\n${line}`;
    } else if (line.length > 0) {
      headers.push(line);
    }
  }

  return headers;
};

const shouldStripHeader = (headerLine: string): boolean => {
  const colonIdx = headerLine.indexOf(":");
  if (colonIdx <= 0) {
    return false;
  }
  const name = headerLine.slice(0, colonIdx).trim().toLowerCase();
  return STRIPPED_HEADERS.has(name) || name.startsWith("x-ses-");
};

const shouldKeepOutboundHeader = (headerLine: string): boolean => {
  const colonIdx = headerLine.indexOf(":");
  if (colonIdx <= 0) {
    return false;
  }
  const name = headerLine.slice(0, colonIdx).trim().toLowerCase();
  return OUTBOUND_ALLOWED_HEADERS.has(name);
};

export const rewriteEmailHeaders = (
  rawEmail: Buffer,
  options: { from: string; replyTo: string },
): Buffer => {
  const { headerBytes, bodyBytes } = splitHeaderAndBody(rawEmail);
  const parsedHeaders = unfoldHeaders(headerBytes.toString("utf8"));
  const preservedHeaders = parsedHeaders.filter((h) => !shouldStripHeader(h));

  const rewrittenHeaders = [
    `From: ${sanitizeHeaderValue(options.from)}`,
    `Reply-To: ${sanitizeHeaderValue(options.replyTo)}`,
    ...preservedHeaders,
  ];

  const headerBuffer = Buffer.from(
    `${rewrittenHeaders.join("\r\n")}\r\n\r\n`,
    "utf8",
  );
  return Buffer.concat([headerBuffer, bodyBytes]);
};

export const rewriteOutboundEmailHeaders = (
  rawEmail: Buffer,
  options: { from: string; to: string; messageId?: string | undefined },
): Buffer => {
  const { headerBytes, bodyBytes } = splitHeaderAndBody(rawEmail);
  const parsedHeaders = unfoldHeaders(headerBytes.toString("utf8"));
  const preservedHeaders = parsedHeaders.filter(shouldKeepOutboundHeader);

  const cleanFrom = sanitizeHeaderValue(options.from);
  const cleanTo = sanitizeHeaderValue(options.to);
  const atIdx = cleanFrom.lastIndexOf("@");
  const fromDomain =
    atIdx !== -1
      ? cleanFrom
          .slice(atIdx + 1)
          .replace(/>+$/, "")
          .trim()
      : "";
  const messageIdDomain = fromDomain || "cloakery.io";
  const cleanMessageId = options.messageId
    ? sanitizeHeaderValue(options.messageId)
    : `<${randomBytes(16).toString("hex")}@${messageIdDomain}>`;

  const rewrittenHeaders = [
    `From: ${cleanFrom}`,
    `To: ${cleanTo}`,
    `Message-ID: ${cleanMessageId}`,
    ...preservedHeaders,
  ];

  const headerBuffer = Buffer.from(
    `${rewrittenHeaders.join("\r\n")}\r\n\r\n`,
    "utf8",
  );
  return Buffer.concat([headerBuffer, bodyBytes]);
};

const wrapBase64 = (buf: Buffer): string => {
  const b64 = buf.toString("base64");
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76));
  }
  return lines.join("\r\n");
};

export const buildFallbackDiagnosticEmail = (params: {
  from: string;
  to: string;
  originalSubject?: string | undefined;
  originalSender?: string | undefined;
  errorReason: string;
  rawEmail: Buffer;
}): Buffer => {
  const boundary = `----=_CloakeryFallback_${randomBytes(12).toString("hex")}`;
  const cleanFrom = sanitizeHeaderValue(params.from);
  const cleanTo = sanitizeHeaderValue(params.to);
  const cleanSubject = params.originalSubject
    ? sanitizeHeaderValue(params.originalSubject)
    : "(no subject)";
  const cleanSender = params.originalSender
    ? sanitizeHeaderValue(params.originalSender)
    : "unknown";
  const cleanError = sanitizeHeaderValue(params.errorReason);

  const attachRaw = params.rawEmail.length <= MAX_FALLBACK_RAW_BYTES;
  const diagnosticLines = [
    "Cloakery encountered an error while processing an inbound email and could not forward it inline.",
    "",
    `Alias: ${cleanFrom}`,
    `Original Sender: ${cleanSender}`,
    `Original Subject: ${cleanSubject}`,
    `Error: ${cleanError}`,
    "",
    attachRaw
      ? "The original raw message is attached as original.eml so no content was lost."
      : `The original raw message (${params.rawEmail.length} bytes) exceeds the ${MAX_FALLBACK_RAW_BYTES}-byte attachment limit and could not be attached.`,
  ];

  const parts: string[] = [
    `From: ${cleanFrom}`,
    `To: ${cleanTo}`,
    `Subject: [Cloakery] Delivery fallback: ${cleanSubject}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="utf-8"',
    "Content-Transfer-Encoding: 7bit",
    "",
    ...diagnosticLines,
    "",
  ];

  if (attachRaw) {
    parts.push(
      `--${boundary}`,
      'Content-Type: message/rfc822; name="original.eml"',
      'Content-Disposition: attachment; filename="original.eml"',
      "Content-Transfer-Encoding: base64",
      "",
      wrapBase64(params.rawEmail),
      "",
    );
  }

  parts.push(`--${boundary}--`, "");

  return Buffer.from(parts.join("\r\n"), "utf8");
};

export const buildOutboundErrorEmail = (params: {
  from: string;
  to: string;
  title?: string | undefined;
  originalSubject?: string | undefined;
  targetRecipient?: string | undefined;
  attemptedSender?: string | undefined;
  errorReason: string;
}): Buffer => {
  const cleanFrom = sanitizeHeaderValue(params.from);
  const cleanTo = sanitizeHeaderValue(params.to);
  const cleanTitle = params.title
    ? sanitizeHeaderValue(params.title)
    : "Outbound delivery failed";
  const cleanSubject = params.originalSubject
    ? sanitizeHeaderValue(params.originalSubject)
    : "(no subject)";
  const cleanError = sanitizeHeaderValue(params.errorReason);

  const bodyLines = [
    "Cloakery could not process an email associated with your alias.",
    "",
    `Alias: ${cleanFrom}`,
  ];

  if (params.attemptedSender) {
    bodyLines.push(
      `Attempted Sender: ${sanitizeHeaderValue(params.attemptedSender)}`,
    );
  }
  if (params.targetRecipient) {
    bodyLines.push(
      `Target Recipient: ${sanitizeHeaderValue(params.targetRecipient)}`,
    );
  }

  bodyLines.push(`Original Subject: ${cleanSubject}`, `Reason: ${cleanError}`);

  const lines = [
    `From: ${cleanFrom}`,
    `To: ${cleanTo}`,
    `Subject: [Cloakery] ${cleanTitle}: ${cleanSubject}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="utf-8"',
    "Content-Transfer-Encoding: 7bit",
    "",
    ...bodyLines,
    "",
  ];

  return Buffer.from(lines.join("\r\n"), "utf8");
};
