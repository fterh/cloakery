import {
  AlreadyExistsException,
  CreateReceiptRuleSetCommand,
  DescribeActiveReceiptRuleSetCommand,
  SESClient,
  SetActiveReceiptRuleSetCommand,
} from "@aws-sdk/client-ses";
import type {
  CloudFormationCustomResourceCreateEvent,
  CloudFormationCustomResourceDeleteEvent,
  CloudFormationCustomResourceUpdateEvent,
  Context,
} from "aws-lambda";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handler } from "../sesRuleSet.js";

const mockContext = {
  logStreamName: "2026/12/08/[$LATEST]abc123",
} as Context;

const makeCreateEvent = (
  ruleSetName: unknown = "cloakery-inbound",
): CloudFormationCustomResourceCreateEvent => ({
  RequestType: "Create",
  ServiceToken:
    "arn:aws:lambda:us-west-1:123456789012:function:ensureSesRuleSet",
  ResponseURL: "https://cfn-response.example.com/signed",
  StackId: "arn:aws:cloudformation:us-west-1:123456789012:stack/cloakery-dev/1",
  RequestId: "req-1",
  LogicalResourceId: "EnsureSesRuleSet",
  ResourceType: "Custom::SesRuleSetActivator",
  ResourceProperties: {
    ServiceToken:
      "arn:aws:lambda:us-west-1:123456789012:function:ensureSesRuleSet",
    RuleSetName: ruleSetName,
  },
});

const makeUpdateEvent = (
  ruleSetName = "cloakery-inbound",
): CloudFormationCustomResourceUpdateEvent => ({
  ...makeCreateEvent(ruleSetName),
  RequestType: "Update",
  PhysicalResourceId: "cloakery-inbound",
  OldResourceProperties: {
    ServiceToken:
      "arn:aws:lambda:us-west-1:123456789012:function:ensureSesRuleSet",
    RuleSetName: "cloakery-inbound",
  },
});

const makeDeleteEvent = (): CloudFormationCustomResourceDeleteEvent => ({
  ...makeCreateEvent("cloakery-inbound"),
  RequestType: "Delete",
  PhysicalResourceId: "cloakery-inbound",
});

describe("ensureSesRuleSet custom resource handler", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 200 })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("creates and activates a new rule set on Create when none is active", async () => {
    const sendSpy = vi
      .spyOn(SESClient.prototype, "send")
      .mockResolvedValueOnce({} as never) // CreateReceiptRuleSetCommand
      .mockResolvedValueOnce({ Metadata: undefined } as never) // DescribeActiveReceiptRuleSetCommand
      .mockResolvedValueOnce({} as never); // SetActiveReceiptRuleSetCommand

    await handler(makeCreateEvent(), mockContext);

    expect(sendSpy).toHaveBeenCalledTimes(3);
    expect(sendSpy.mock.calls[0]?.[0]).toBeInstanceOf(
      CreateReceiptRuleSetCommand,
    );
    expect(sendSpy.mock.calls[1]?.[0]).toBeInstanceOf(
      DescribeActiveReceiptRuleSetCommand,
    );
    expect(sendSpy.mock.calls[2]?.[0]).toBeInstanceOf(
      SetActiveReceiptRuleSetCommand,
    );

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    expect(url).toBe("https://cfn-response.example.com/signed");
    expect(init?.method).toBe("PUT");
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      Status: "SUCCESS",
      PhysicalResourceId: "cloakery-inbound",
      Data: { RuleSetName: "cloakery-inbound" },
    });
  });

  it("ignores AlreadyExistsException and skips activation when already active", async () => {
    const alreadyExists = new AlreadyExistsException({
      message: "Already exists",
      $metadata: {},
    });
    const sendSpy = vi
      .spyOn(SESClient.prototype, "send")
      .mockRejectedValueOnce(alreadyExists)
      .mockResolvedValueOnce({
        Metadata: { Name: "cloakery-inbound" },
      } as never);

    await handler(makeUpdateEvent("cloakery-inbound"), mockContext);

    expect(sendSpy).toHaveBeenCalledTimes(2);
    const [, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    const body = JSON.parse(String(init?.body));
    expect(body.Status).toBe("SUCCESS");
    expect(body.PhysicalResourceId).toBe("cloakery-inbound");
  });

  it("activates the rule set if it already exists but another rule set is active", async () => {
    const alreadyExists = new AlreadyExistsException({
      message: "Already exists",
      $metadata: {},
    });
    const sendSpy = vi
      .spyOn(SESClient.prototype, "send")
      .mockRejectedValueOnce(alreadyExists)
      .mockResolvedValueOnce({
        Metadata: { Name: "other-rule-set" },
      } as never)
      .mockResolvedValueOnce({} as never);

    await handler(makeCreateEvent("cloakery-inbound"), mockContext);

    expect(sendSpy).toHaveBeenCalledTimes(3);
    expect(sendSpy.mock.calls[2]?.[0]).toBeInstanceOf(
      SetActiveReceiptRuleSetCommand,
    );
    const [, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    const body = JSON.parse(String(init?.body));
    expect(body.Status).toBe("SUCCESS");
  });

  it("performs a safe no-op on Delete without deleting or deactivating the shared rule set", async () => {
    const sendSpy = vi.spyOn(SESClient.prototype, "send");

    await handler(makeDeleteEvent(), mockContext);

    expect(sendSpy).not.toHaveBeenCalled();
    const [, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      Status: "SUCCESS",
      PhysicalResourceId: "cloakery-inbound",
    });
  });

  it("sends FAILED to CloudFormation when RuleSetName is missing or SES throws an unexpected error", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await handler(makeCreateEvent(""), mockContext);
    consoleSpy.mockRestore();

    const [, init1] = vi.mocked(fetch).mock.calls[0] ?? [];
    const body1 = JSON.parse(String(init1?.body));
    expect(body1).toMatchObject({
      Status: "FAILED",
      PhysicalResourceId: mockContext.logStreamName,
      Reason: "RuleSetName resource property must be a non-empty string",
    });

    vi.mocked(fetch).mockClear();
    vi.spyOn(SESClient.prototype, "send").mockRejectedValueOnce(
      new Error("AccessDeniedException"),
    );
    const consoleSpy2 = vi.spyOn(console, "error").mockImplementation(() => {});
    await handler(makeCreateEvent("cloakery-inbound"), mockContext);
    consoleSpy2.mockRestore();

    const [, init2] = vi.mocked(fetch).mock.calls[0] ?? [];
    const body2 = JSON.parse(String(init2?.body));
    expect(body2).toMatchObject({
      Status: "FAILED",
      PhysicalResourceId: mockContext.logStreamName,
      Reason: "AccessDeniedException",
    });
  });

  it("throws when CloudFormation ResponseURL returns a non-2xx status", async () => {
    vi.spyOn(SESClient.prototype, "send")
      .mockResolvedValueOnce({} as never)
      .mockResolvedValueOnce({
        Metadata: { Name: "cloakery-inbound" },
      } as never);
    vi.mocked(fetch).mockResolvedValue(
      new Response(null, { status: 500, statusText: "Internal Server Error" }),
    );

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(handler(makeCreateEvent(), mockContext)).rejects.toThrow(
      "Failed to send CloudFormation response: 500 Internal Server Error",
    );
    consoleSpy.mockRestore();
  });
});
