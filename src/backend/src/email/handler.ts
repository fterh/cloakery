import type { SESEvent, SESEventRecord } from "aws-lambda";
import {
  deleteExpiredAliasesByUserId,
  getInboundAliasTarget,
  type InboundAliasTarget,
  incrementSpamBlocked,
} from "../lib/db.js";
import {
  type InboundRecipient,
  type OutboundRecipientParseResult,
  parseInboundRecipient,
  parseOutboundRecipient,
} from "./address.js";
import { deleteRawEmail, getRawEmail } from "./clients.js";
import {
  handleDirectSelfEmailError,
  isDirectSelfEmailFromMetadata,
  processInboundTarget,
} from "./inbound.js";
import { notifyOutboundError, processOutboundTarget } from "./outbound.js";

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

  const inboundRecipients = new Map<string, InboundRecipient>();
  const outboundRecipients = new Map<
    string,
    Exclude<OutboundRecipientParseResult, null>
  >();

  for (const rawRecipient of record.ses.receipt.recipients) {
    const parsedInbound = parseInboundRecipient(
      rawRecipient,
      config.emailDomain,
    );
    if (parsedInbound) {
      inboundRecipients.set(
        `${parsedInbound.username}:${parsedInbound.alias}`,
        parsedInbound,
      );
      continue;
    }

    const parsedOutbound = parseOutboundRecipient(
      rawRecipient,
      config.emailDomain,
    );
    if (parsedOutbound) {
      outboundRecipients.set(
        `${parsedOutbound.username}:${parsedOutbound.alias}:${parsedOutbound.rawEncoded}`,
        parsedOutbound,
      );
    }
  }

  if (inboundRecipients.size === 0 && outboundRecipients.size === 0) {
    await cleanupStagedEmail(config.inboundBucket, s3Key, messageId);
    return;
  }

  const targetCache = new Map<string, InboundAliasTarget | null>();
  const lookupAliasTarget = async (
    username: string,
    alias: string,
  ): Promise<InboundAliasTarget | null> => {
    const key = `${username}:${alias}`;
    if (targetCache.has(key)) {
      return targetCache.get(key) ?? null;
    }
    const target = await getInboundAliasTarget(username, alias);
    if (target?.expiresAt != null && target.expiresAt.getTime() <= Date.now()) {
      try {
        await deleteExpiredAliasesByUserId(target.userId);
      } catch (err) {
        console.error(
          "Failed to lazy-delete expired aliases during email processing",
          {
            userId: target.userId,
            aliasId: target.aliasId,
            error: err instanceof Error ? err.message : String(err),
          },
        );
      }
      targetCache.set(key, null);
      return null;
    }
    targetCache.set(key, target);
    return target;
  };

  const blockedByVerdict = isSpamOrVirus(record);
  const deliverableInboundTargets: InboundAliasTarget[] = [];
  const pendingOutboundTargets: Array<{
    target: InboundAliasTarget;
    parsedRecipient: Exclude<OutboundRecipientParseResult, null>;
  }> = [];
  let hasError = false;

  for (const { username, alias } of inboundRecipients.values()) {
    const target = await lookupAliasTarget(username, alias);
    if (!target) {
      continue;
    }

    const selfSender = isDirectSelfEmailFromMetadata(record, target.realEmail);
    if (selfSender) {
      const res = await handleDirectSelfEmailError({
        record,
        target,
        emailDomain: config.emailDomain,
        sender: selfSender,
      });
      hasError = hasError || res.hasError;
      continue;
    }

    if (!target.isActive || blockedByVerdict) {
      await incrementSpamBlocked(target.aliasId);
      continue;
    }

    deliverableInboundTargets.push(target);
  }

  for (const parsedRecipient of outboundRecipients.values()) {
    const target = await lookupAliasTarget(
      parsedRecipient.username,
      parsedRecipient.alias,
    );
    if (!target) {
      console.warn("Dropping outbound email for unknown alias", {
        messageId,
        username: parsedRecipient.username,
        alias: parsedRecipient.alias,
      });
      continue;
    }

    if (blockedByVerdict) {
      const aliasAddress = `${target.alias}@${target.username}.${config.emailDomain}`;
      const targetRecipient = parsedRecipient.ok
        ? parsedRecipient.recipientEmail
        : undefined;
      console.warn("Dropped outbound email failing spam/virus verdict", {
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
        originalSubject: record.ses.mail.commonHeaders?.subject,
        targetRecipient,
        attemptedSender: record.ses.mail.source || undefined,
        errorReason:
          "Outbound email was blocked because it failed spam or virus checks.",
      });
      hasError = hasError || !notified;
      continue;
    }

    pendingOutboundTargets.push({ target, parsedRecipient });
  }

  if (
    deliverableInboundTargets.length === 0 &&
    pendingOutboundTargets.length === 0
  ) {
    if (!hasError) {
      await cleanupStagedEmail(config.inboundBucket, s3Key, messageId);
    }
    return;
  }

  const rawEmail = await getRawEmail(config.inboundBucket, s3Key);

  for (const target of deliverableInboundTargets) {
    const res = await processInboundTarget({
      record,
      target,
      rawEmail,
      emailDomain: config.emailDomain,
    });
    hasError = hasError || res.hasError;
  }

  for (const { target, parsedRecipient } of pendingOutboundTargets) {
    const res = await processOutboundTarget({
      record,
      target,
      parsedRecipient,
      rawEmail,
      emailDomain: config.emailDomain,
    });
    hasError = hasError || res.hasError;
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
