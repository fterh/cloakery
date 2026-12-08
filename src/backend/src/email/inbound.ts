import type { SESEvent, SESEventRecord } from "aws-lambda";
import PostalMime from "postal-mime";
import {
  getInboundAliasTarget,
  type InboundAliasTarget,
  incrementEmailsForwarded,
  incrementSpamBlocked,
} from "../lib/db.js";
import {
  encodeReplyTo,
  formatForwardFrom,
  parseInboundRecipient,
} from "./address.js";
import { deleteRawEmail, getRawEmail, sendRawEmail } from "./clients.js";
import { buildFallbackDiagnosticEmail, rewriteEmailHeaders } from "./mime.js";

const getRequiredConfig = () => {
  const emailDomain = process.env.EMAIL_DOMAIN;
  const inboundBucket = process.env.INBOUND_BUCKET;
  const inboundPrefix = process.env.INBOUND_PREFIX ?? "inbound/";

  if (!emailDomain || !inboundBucket) {
    throw new Error(
      "Missing EMAIL_DOMAIN or INBOUND_BUCKET environment variables",
    );
  }

  return { emailDomain, inboundBucket, inboundPrefix };
};

const isSpamOrVirus = (record: SESEventRecord): boolean => {
  const { spamVerdict, virusVerdict } = record.ses.receipt;
  return spamVerdict?.status === "FAIL" || virusVerdict?.status === "FAIL";
};

const cleanupStagedEmail = async (
  bucket: string,
  key: string,
  messageId: string,
): Promise<void> => {
  try {
    await deleteRawEmail(bucket, key);
  } catch (cleanupErr) {
    console.error("Failed to delete staged inbound email", {
      messageId,
      error:
        cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
    });
  }
};

const processRecord = async (
  record: SESEventRecord,
  config: { emailDomain: string; inboundBucket: string; inboundPrefix: string },
): Promise<void> => {
  const messageId = record.ses.mail.messageId;
  const s3Key = `${config.inboundPrefix}${messageId}`;

  const parsedRecipients = new Map<
    string,
    { alias: string; username: string }
  >();
  for (const rawRecipient of record.ses.receipt.recipients) {
    const parsed = parseInboundRecipient(rawRecipient, config.emailDomain);
    if (parsed) {
      parsedRecipients.set(`${parsed.username}:${parsed.alias}`, parsed);
    }
  }

  if (parsedRecipients.size === 0) {
    await cleanupStagedEmail(config.inboundBucket, s3Key, messageId);
    return;
  }

  const blockedByVerdict = isSpamOrVirus(record);
  const deliverableTargets: InboundAliasTarget[] = [];

  for (const { username, alias } of parsedRecipients.values()) {
    const target = await getInboundAliasTarget(username, alias);
    if (!target) {
      continue;
    }

    if (!target.isActive || blockedByVerdict) {
      await incrementSpamBlocked(target.aliasId);
      continue;
    }

    deliverableTargets.push(target);
  }

  if (deliverableTargets.length === 0) {
    await cleanupStagedEmail(config.inboundBucket, s3Key, messageId);
    return;
  }

  const rawEmail = await getRawEmail(config.inboundBucket, s3Key);
  let hasError = false;

  for (const target of deliverableTargets) {
    const aliasAddress = `${target.alias}@${target.username}.${config.emailDomain}`;
    try {
      const parsed = await PostalMime.parse(rawEmail);
      const senderEmail = parsed.from?.address || record.ses.mail.source;

      const replyTo = encodeReplyTo({
        alias: target.alias,
        username: target.username,
        emailDomain: config.emailDomain,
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
  }

  if (!hasError) {
    await cleanupStagedEmail(config.inboundBucket, s3Key, messageId);
  }
};

export const handler = async (event: SESEvent): Promise<void> => {
  const config = getRequiredConfig();
  for (const record of event.Records) {
    await processRecord(record, config);
  }
};
