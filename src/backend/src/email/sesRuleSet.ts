import {
  AlreadyExistsException,
  CreateReceiptRuleSetCommand,
  DescribeActiveReceiptRuleSetCommand,
  SESClient,
  SetActiveReceiptRuleSetCommand,
} from "@aws-sdk/client-ses";
import type { CloudFormationCustomResourceEvent, Context } from "aws-lambda";

const sesClient = new SESClient({});

const isAlreadyExistsError = (err: unknown): boolean =>
  err instanceof AlreadyExistsException ||
  (typeof err === "object" &&
    err !== null &&
    "name" in err &&
    err.name === "AlreadyExistsException");

export const ensureRuleSetActive = async (
  ruleSetName: string,
  client: Pick<SESClient, "send"> = sesClient,
): Promise<void> => {
  try {
    await client.send(
      new CreateReceiptRuleSetCommand({ RuleSetName: ruleSetName }),
    );
  } catch (err) {
    if (!isAlreadyExistsError(err)) {
      throw err;
    }
  }

  const active = await client.send(new DescribeActiveReceiptRuleSetCommand({}));
  if (active.Metadata?.Name !== ruleSetName) {
    await client.send(
      new SetActiveReceiptRuleSetCommand({ RuleSetName: ruleSetName }),
    );
  }
};

const sendCloudFormationResponse = async (params: {
  event: CloudFormationCustomResourceEvent;
  status: "SUCCESS" | "FAILED";
  physicalResourceId: string;
  reason?: string;
  data?: Record<string, string>;
}): Promise<void> => {
  const payload = JSON.stringify({
    Status: params.status,
    Reason: params.reason ?? "OK",
    PhysicalResourceId: params.physicalResourceId,
    StackId: params.event.StackId,
    RequestId: params.event.RequestId,
    LogicalResourceId: params.event.LogicalResourceId,
    ...(params.data ? { Data: params.data } : {}),
  });

  const resp = await fetch(params.event.ResponseURL, {
    method: "PUT",
    headers: {
      "content-type": "",
      "content-length": String(Buffer.byteLength(payload)),
    },
    body: payload,
  });

  if (!resp.ok) {
    throw new Error(
      `Failed to send CloudFormation response: ${resp.status} ${resp.statusText}`,
    );
  }
};

export const handler = async (
  event: CloudFormationCustomResourceEvent,
  context: Context,
): Promise<void> => {
  if (event.RequestType === "Delete") {
    // Safe no-op: never delete or deactivate the shared rule set when tearing down a stage.
    await sendCloudFormationResponse({
      event,
      status: "SUCCESS",
      physicalResourceId: event.PhysicalResourceId,
    });
    return;
  }

  const fallbackPhysicalId =
    "PhysicalResourceId" in event && event.PhysicalResourceId
      ? event.PhysicalResourceId
      : context.logStreamName;

  try {
    const rawName = event.ResourceProperties.RuleSetName;
    if (typeof rawName !== "string" || rawName.trim().length === 0) {
      throw new Error(
        "RuleSetName resource property must be a non-empty string",
      );
    }

    const ruleSetName = rawName.trim();
    await ensureRuleSetActive(ruleSetName);

    await sendCloudFormationResponse({
      event,
      status: "SUCCESS",
      physicalResourceId: ruleSetName,
      data: { RuleSetName: ruleSetName },
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error("Failed to ensure SES receipt rule set", {
      requestType: event.RequestType,
      error: reason,
    });
    await sendCloudFormationResponse({
      event,
      status: "FAILED",
      physicalResourceId: fallbackPhysicalId,
      reason,
    });
  }
};
