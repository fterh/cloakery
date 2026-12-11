import type { SESEventRecord } from "aws-lambda";
import PostalMime, { addressParser, type Email } from "postal-mime";
import type { InboundAliasTarget } from "../lib/db.js";
import {
  isSameEmailAddress,
  type OutboundRecipientParseResult,
} from "./address.js";
import { sendRawEmail } from "./clients.js";
import {
  buildOutboundErrorEmail,
  rewriteOutboundEmailHeaders,
} from "./mime.js";

export type OutboundSenderVerification =
  | { ok: true; senderEmail: string }
  | { ok: false; attemptedSender?: string | undefined; reason: string };

export const verifyOutboundSender = (
  record: SESEventRecord,
  parsed: Email,
  realEmail: string,
): OutboundSenderVerification => {
  const fromHeaders = parsed.headers.filter((h) => h.key === "from");
  if (fromHeaders.length === 0) {
    return {
      ok: false,
      attemptedSender: record.ses.mail.source || undefined,
      reason: "Missing From header",
    };
  }

  if (fromHeaders.length > 1) {
    return {
      ok: false,
      attemptedSender: record.ses.mail.source || undefined,
      reason: "Multiple From headers are not allowed",
    };
  }

  const firstFromHeader = fromHeaders[0];
  if (!firstFromHeader) {
    return {
      ok: false,
      attemptedSender: record.ses.mail.source || undefined,
      reason: "Missing From header",
    };
  }

  const addresses = addressParser(firstFromHeader.value, {
    flatten: true,
  }).filter((entry) => "address" in entry && Boolean(entry.address?.trim()));

  if (addresses.length !== 1) {
    const joined = addresses
      .map((entry) => entry.address?.trim())
      .filter(Boolean)
      .join(", ");
    return {
      ok: false,
      attemptedSender: joined || record.ses.mail.source || undefined,
      reason: "From header must contain exactly one email address",
    };
  }

  const headerFrom = addresses[0]?.address?.trim() ?? "";
  if (!isSameEmailAddress(headerFrom, realEmail)) {
    return {
      ok: false,
      attemptedSender: headerFrom,
      reason: `Sender (${headerFrom}) does not match the registered email address for this alias`,
    };
  }

  const dmarcStatus = record.ses.receipt.dmarcVerdict?.status;
  if (dmarcStatus === "FAIL") {
    return {
      ok: false,
      attemptedSender: headerFrom,
      reason: "Sender failed DMARC authentication",
    };
  }

  const spfStatus = record.ses.receipt.spfVerdict?.status;
  const envelopeFrom = record.ses.mail.source;
  const isAuthenticated =
    dmarcStatus === "PASS" ||
    (spfStatus === "PASS" && isSameEmailAddress(envelopeFrom, realEmail));

  if (!isAuthenticated) {
    return {
      ok: false,
      attemptedSender: headerFrom,
      reason:
        "Sender could not be authenticated (DMARC or aligned SPF required)",
    };
  }

  return { ok: true, senderEmail: headerFrom };
};

export const notifyOutboundError = async (params: {
  messageId: string;
  aliasId: string;
  aliasAddress: string;
  realEmail: string;
  title?: string | undefined;
  originalSubject?: string | undefined;
  targetRecipient?: string | undefined;
  attemptedSender?: string | undefined;
  errorReason: string;
}): Promise<boolean> => {
  try {
    const notice = buildOutboundErrorEmail({
      from: params.aliasAddress,
      to: params.realEmail,
      title: params.title,
      originalSubject: params.originalSubject,
      targetRecipient: params.targetRecipient,
      attemptedSender: params.attemptedSender,
      errorReason: params.errorReason,
    });
    await sendRawEmail(notice, [params.realEmail]);
    return true;
  } catch (notifyErr) {
    console.error("Failed to send outbound error notification email", {
      messageId: params.messageId,
      aliasId: params.aliasId,
      aliasAddress: params.aliasAddress,
      error: notifyErr instanceof Error ? notifyErr.message : String(notifyErr),
    });
    return false;
  }
};

export const processOutboundTarget = async (params: {
  record: SESEventRecord;
  target: InboundAliasTarget;
  parsedRecipient: Exclude<OutboundRecipientParseResult, null>;
  rawEmail: Buffer;
  emailDomain: string;
}): Promise<{ hasError: boolean }> => {
  const { record, target, parsedRecipient, rawEmail, emailDomain } = params;
  const messageId = record.ses.mail.messageId;
  const aliasAddress = `${target.alias}@${target.username}.${emailDomain}`;
  const targetRecipient = parsedRecipient.ok
    ? parsedRecipient.recipientEmail
    : undefined;
  const fallbackSubject = record.ses.mail.commonHeaders?.subject;

  let parsed: Email;
  try {
    parsed = await PostalMime.parse(rawEmail);
  } catch (parseErr) {
    const errorReason =
      parseErr instanceof Error ? parseErr.message : String(parseErr);
    console.error("Failed to parse outbound email MIME", {
      messageId,
      aliasId: target.aliasId,
      aliasAddress,
      targetRecipient,
      error: errorReason,
    });
    await notifyOutboundError({
      messageId,
      aliasId: target.aliasId,
      aliasAddress,
      realEmail: target.realEmail,
      originalSubject: fallbackSubject,
      targetRecipient,
      attemptedSender: record.ses.mail.source || undefined,
      errorReason: `Failed to parse outbound email: ${errorReason}`,
    });
    return { hasError: true };
  }

  const originalSubject = parsed.subject ?? fallbackSubject;
  const verification = verifyOutboundSender(record, parsed, target.realEmail);
  if (!verification.ok) {
    console.warn("Dropped unauthorized outbound email attempt", {
      messageId,
      aliasId: target.aliasId,
      aliasAddress,
      attemptedSender: verification.attemptedSender,
      targetRecipient,
      reason: verification.reason,
    });
    const notified = await notifyOutboundError({
      messageId,
      aliasId: target.aliasId,
      aliasAddress,
      realEmail: target.realEmail,
      title: "Unauthorized outbound attempt blocked",
      originalSubject,
      targetRecipient,
      attemptedSender: verification.attemptedSender,
      errorReason: verification.reason,
    });
    return { hasError: !notified };
  }

  if (!target.isActive) {
    console.warn("Blocked outbound email for paused alias", {
      messageId,
      aliasId: target.aliasId,
      aliasAddress,
      targetRecipient,
    });
    const notified = await notifyOutboundError({
      messageId,
      aliasId: target.aliasId,
      aliasAddress,
      realEmail: target.realEmail,
      title: "Outbound delivery failed",
      originalSubject,
      targetRecipient,
      errorReason:
        "This alias is currently paused. Re-enable it in Cloakery before sending emails from it.",
    });
    return { hasError: !notified };
  }

  if (!parsedRecipient.ok) {
    console.error("Invalid outbound reply address", {
      messageId,
      aliasId: target.aliasId,
      aliasAddress,
      error: parsedRecipient.errorReason,
    });
    const notified = await notifyOutboundError({
      messageId,
      aliasId: target.aliasId,
      aliasAddress,
      realEmail: target.realEmail,
      title: "Outbound delivery failed",
      originalSubject,
      errorReason: parsedRecipient.errorReason,
    });
    return { hasError: !notified };
  }

  try {
    const rewritten = rewriteOutboundEmailHeaders(rawEmail, {
      from: aliasAddress,
      to: parsedRecipient.recipientEmail,
    });
    await sendRawEmail(rewritten, [parsedRecipient.recipientEmail]);
    return { hasError: false };
  } catch (sendErr) {
    const errorReason =
      sendErr instanceof Error ? sendErr.message : String(sendErr);
    console.error("Failed to send outbound email", {
      messageId,
      aliasId: target.aliasId,
      aliasAddress,
      targetRecipient: parsedRecipient.recipientEmail,
      error: errorReason,
    });
    await notifyOutboundError({
      messageId,
      aliasId: target.aliasId,
      aliasAddress,
      realEmail: target.realEmail,
      title: "Outbound delivery failed",
      originalSubject,
      targetRecipient: parsedRecipient.recipientEmail,
      errorReason,
    });
    return { hasError: true };
  }
};
