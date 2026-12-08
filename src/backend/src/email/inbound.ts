import type { SESEventRecord } from "aws-lambda";
import PostalMime, { addressParser, type Email } from "postal-mime";
import {
  type InboundAliasTarget,
  incrementEmailsForwarded,
} from "../lib/db.js";
import {
  encodeReplyTo,
  formatForwardFrom,
  isSameEmailAddress,
} from "./address.js";
import { sendRawEmail } from "./clients.js";
import {
  buildFallbackDiagnosticEmail,
  buildOutboundErrorEmail,
  rewriteEmailHeaders,
} from "./mime.js";

export const isDirectSelfEmailFromMetadata = (
  record: SESEventRecord,
  realEmail: string,
): string | null => {
  if (isSameEmailAddress(record.ses.mail.source, realEmail)) {
    return record.ses.mail.source;
  }

  for (const fromEntry of record.ses.mail.commonHeaders?.from ?? []) {
    const parsed = addressParser(fromEntry, { flatten: true });
    for (const addr of parsed) {
      if (addr.address && isSameEmailAddress(addr.address, realEmail)) {
        return addr.address.trim();
      }
    }
  }

  return null;
};

const findSelfSenderInParsedEmail = (
  parsed: Email,
  realEmail: string,
): string | null => {
  if (
    parsed.from?.address &&
    isSameEmailAddress(parsed.from.address, realEmail)
  ) {
    return parsed.from.address.trim();
  }

  for (const header of parsed.headers) {
    if (header.key !== "from") {
      continue;
    }
    const addresses = addressParser(header.value, { flatten: true });
    for (const addr of addresses) {
      if (addr.address && isSameEmailAddress(addr.address, realEmail)) {
        return addr.address.trim();
      }
    }
  }

  return null;
};

export const handleDirectSelfEmailError = async (params: {
  record: SESEventRecord;
  target: InboundAliasTarget;
  emailDomain: string;
  sender: string;
  subject?: string | undefined;
}): Promise<{ hasError: boolean }> => {
  const { record, target, emailDomain, sender, subject } = params;
  const messageId = record.ses.mail.messageId;
  const aliasAddress = `${target.alias}@${target.username}.${emailDomain}`;

  console.error("User sent email directly to plain alias address", {
    messageId,
    aliasId: target.aliasId,
    aliasAddress,
    sender,
  });

  try {
    const errorEmail = buildOutboundErrorEmail({
      from: aliasAddress,
      to: target.realEmail,
      title: "Cannot send directly to alias",
      originalSubject: subject ?? record.ses.mail.commonHeaders?.subject,
      attemptedSender: sender,
      errorReason:
        "Sending directly to an alias address is not supported. To send an email from this alias, reply to a forwarded message using its encoded reply address.",
    });
    await sendRawEmail(errorEmail, [target.realEmail]);
    return { hasError: false };
  } catch (err) {
    console.error("Failed to send direct self-email error notification", {
      messageId,
      aliasId: target.aliasId,
      aliasAddress,
      error: err instanceof Error ? err.message : String(err),
    });
    return { hasError: true };
  }
};

export const processInboundTarget = async (params: {
  record: SESEventRecord;
  target: InboundAliasTarget;
  rawEmail: Buffer;
  emailDomain: string;
}): Promise<{ hasError: boolean }> => {
  const { record, target, rawEmail, emailDomain } = params;
  const messageId = record.ses.mail.messageId;
  const aliasAddress = `${target.alias}@${target.username}.${emailDomain}`;
  let hasError = false;

  try {
    const parsed = await PostalMime.parse(rawEmail);
    const selfSender = findSelfSenderInParsedEmail(parsed, target.realEmail);
    if (selfSender) {
      return await handleDirectSelfEmailError({
        record,
        target,
        emailDomain,
        sender: selfSender,
        subject: parsed.subject,
      });
    }

    const senderEmail = parsed.from?.address || record.ses.mail.source;

    const replyTo = encodeReplyTo({
      alias: target.alias,
      username: target.username,
      emailDomain,
      senderEmail,
    });

    const from = formatForwardFrom(
      parsed.from,
      record.ses.mail.source,
      replyTo.address,
    );

    const forwarded = rewriteEmailHeaders(rawEmail, {
      from,
      replyTo: replyTo.address,
    });
    await sendRawEmail(forwarded, [target.realEmail]);
    await incrementEmailsForwarded(target.aliasId);

    if (replyTo.exceedsLocalPartLimit) {
      try {
        const precautionary = buildFallbackDiagnosticEmail({
          from: aliasAddress,
          to: target.realEmail,
          originalSubject: record.ses.mail.commonHeaders?.subject,
          originalSender: record.ses.mail.source,
          errorReason:
            "Reply-To local-part exceeded 64 characters; forwarded inline and attached raw .eml as a precaution",
          rawEmail,
        });
        await sendRawEmail(precautionary, [target.realEmail]);
      } catch (precautionaryErr) {
        hasError = true;
        console.error("Failed to send precautionary .eml attachment email", {
          messageId,
          aliasId: target.aliasId,
          error:
            precautionaryErr instanceof Error
              ? precautionaryErr.message
              : String(precautionaryErr),
        });
      }
    }
  } catch (err) {
    hasError = true;
    const errorReason = err instanceof Error ? err.message : String(err);
    console.error("Failed to forward inbound email inline", {
      messageId,
      aliasId: target.aliasId,
      error: errorReason,
    });

    try {
      const fallback = buildFallbackDiagnosticEmail({
        from: aliasAddress,
        to: target.realEmail,
        originalSubject: record.ses.mail.commonHeaders?.subject,
        originalSender: record.ses.mail.source,
        errorReason,
        rawEmail,
      });
      await sendRawEmail(fallback, [target.realEmail]);
    } catch (fallbackErr) {
      console.error("Failed to send fallback diagnostic email", {
        messageId,
        aliasId: target.aliasId,
        error:
          fallbackErr instanceof Error
            ? fallbackErr.message
            : String(fallbackErr),
      });
    }
  }

  return { hasError };
};
