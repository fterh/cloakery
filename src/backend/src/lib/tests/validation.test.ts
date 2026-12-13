import { describe, expect, it } from "vitest";
import {
  isValidAlias,
  isValidEmail,
  isValidUsername,
  parseExpiresAt,
} from "../validation.js";

describe("isValidAlias", () => {
  it("accepts valid aliases", () => {
    expect(isValidAlias("hello")).toBe(true);
    expect(isValidAlias("hello-world")).toBe(true);
    expect(isValidAlias("hello_world")).toBe(true);
    expect(isValidAlias("a")).toBe(true);
    expect(isValidAlias("123")).toBe(true);
    expect(isValidAlias("a".repeat(64))).toBe(true);
  });

  it("rejects invalid aliases", () => {
    expect(isValidAlias("")).toBe(false);
    expect(isValidAlias("Hello")).toBe(false);
    expect(isValidAlias("-hello")).toBe(false);
    expect(isValidAlias("hello-")).toBe(false);
    expect(isValidAlias("hello--world")).toBe(false);
    expect(isValidAlias("hello.world")).toBe(false);
    expect(isValidAlias("a".repeat(65))).toBe(false);
  });
});

describe("isValidUsername", () => {
  it("accepts valid single-char, hyphenated, numeric, and 50-char usernames", () => {
    expect(isValidUsername("a")).toBe(true);
    expect(isValidUsername("9")).toBe(true);
    expect(isValidUsername("fterh-dev")).toBe(true);
    expect(isValidUsername("alice123")).toBe(true);
    expect(isValidUsername("12345")).toBe(true);
    expect(isValidUsername("a--b")).toBe(true);
    expect(isValidUsername("a".repeat(50))).toBe(true);
  });

  it("rejects underscores, uppercase, dots, leading/trailing hyphens, empty, and >50 chars", () => {
    expect(isValidUsername("")).toBe(false);
    expect(isValidUsername("fterh_dev")).toBe(false);
    expect(isValidUsername("Alice")).toBe(false);
    expect(isValidUsername("a.b")).toBe(false);
    expect(isValidUsername("-alice")).toBe(false);
    expect(isValidUsername("alice-")).toBe(false);
    expect(isValidUsername("-")).toBe(false);
    expect(isValidUsername("alice smith")).toBe(false);
    expect(isValidUsername("a".repeat(51))).toBe(false);
  });
});

describe("isValidEmail", () => {
  it("accepts standard, plus-tagged, and subdomain email addresses", () => {
    expect(isValidEmail("alice@example.com")).toBe(true);
    expect(isValidEmail("alice+news@example.com")).toBe(true);
    expect(isValidEmail("alice.smith@mail.sub.example.co.uk")).toBe(true);
    expect(isValidEmail("Alice@Example.COM")).toBe(true);
    expect(isValidEmail("user_1@my-domain.io")).toBe(true);
  });

  it("rejects malformed emails", () => {
    expect(isValidEmail("")).toBe(false);
    expect(isValidEmail("not-an-email")).toBe(false);
    expect(isValidEmail("alice@localhost")).toBe(false);
    expect(isValidEmail("alice@bad_domain.com")).toBe(false);
    expect(isValidEmail("alice@example.c")).toBe(false);
    expect(isValidEmail("alice@example.123")).toBe(false);
    expect(isValidEmail("alice @example.com")).toBe(false);
    expect(isValidEmail("alice@example.com\n")).toBe(false);
    expect(isValidEmail(".alice@example.com")).toBe(false);
    expect(isValidEmail("alice.@example.com")).toBe(false);
    expect(isValidEmail("al..ice@example.com")).toBe(false);
    expect(isValidEmail("a@b@example.com")).toBe(false);
    expect(isValidEmail("@example.com")).toBe(false);
    expect(isValidEmail("alice@")).toBe(false);
    expect(isValidEmail("alice@-bad.com")).toBe(false);
    expect(isValidEmail("alice@bad-.com")).toBe(false);
    expect(isValidEmail(`${"a".repeat(65)}@example.com`)).toBe(false);
    expect(isValidEmail(`a@${"b".repeat(250)}.com`)).toBe(false);
    expect(isValidEmail(`${"a".repeat(244)}@example.com`)).toBe(false); // 256 chars
  });
});

describe("parseExpiresAt", () => {
  const now = new Date("2026-12-13T06:00:00.000Z");

  it("differentiates undefined and null", () => {
    expect(parseExpiresAt(undefined, now)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(parseExpiresAt(null, now)).toEqual({ ok: true, value: null });
  });

  it("accepts future ISO-8601 timestamps with Z or explicit offsets", () => {
    expect(parseExpiresAt("2026-12-20T12:00:00.000Z", now)).toEqual({
      ok: true,
      value: new Date("2026-12-20T12:00:00.000Z"),
    });
    expect(parseExpiresAt("2026-12-20T20:00:00+08:00", now)).toEqual({
      ok: true,
      value: new Date("2026-12-20T12:00:00.000Z"),
    });
    expect(parseExpiresAt("2026-12-20T07:00:00-05:00", now)).toEqual({
      ok: true,
      value: new Date("2026-12-20T12:00:00.000Z"),
    });
    expect(parseExpiresAt("2026-12-20T17:30:00+05:30", now)).toEqual({
      ok: true,
      value: new Date("2026-12-20T12:00:00.000Z"),
    });
    expect(parseExpiresAt("2026-12-20T12:00Z", now)).toEqual({
      ok: true,
      value: new Date("2026-12-20T12:00:00.000Z"),
    });
  });

  it("enforces strict future boundary (now rejected, now + 1ms accepted)", () => {
    expect(parseExpiresAt("2026-12-13T06:00:00.000Z", now)).toEqual({
      ok: false,
      error: "Expiration time must be in the future",
    });
    expect(parseExpiresAt("2026-12-13T06:00:00.001Z", now)).toEqual({
      ok: true,
      value: new Date("2026-12-13T06:00:00.001Z"),
    });
  });

  it("validates leap days and impossible calendar dates", () => {
    expect(parseExpiresAt("2028-02-29T12:00:00Z", now)).toEqual({
      ok: true,
      value: new Date("2028-02-29T12:00:00.000Z"),
    });
    expect(parseExpiresAt("2027-02-29T12:00:00Z", now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
    expect(parseExpiresAt("2026-12-32T12:00:00Z", now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
    expect(parseExpiresAt("2027-04-31T12:00:00Z", now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
  });

  it("validates timezone offset bounds", () => {
    expect(parseExpiresAt("2026-12-20T12:00:00+14:00", now)).toEqual({
      ok: true,
      value: new Date("2026-12-19T22:00:00.000Z"),
    });
    expect(parseExpiresAt("2026-12-20T12:00:00-12:00", now)).toEqual({
      ok: true,
      value: new Date("2026-12-21T00:00:00.000Z"),
    });
    expect(parseExpiresAt("2026-12-20T12:00:00+15:00", now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
    expect(parseExpiresAt("2026-12-20T12:00:00+14:01", now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
    expect(parseExpiresAt("2026-12-20T12:00:00+08:60", now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
  });

  it("rejects empty string, timezone-naive strings, past timestamps, and non-strings", () => {
    expect(parseExpiresAt("", now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
    expect(parseExpiresAt("2026-12-20T12:00:00", now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
    expect(parseExpiresAt("2026-12-13T05:59:59.999Z", now)).toEqual({
      ok: false,
      error: "Expiration time must be in the future",
    });
    expect(parseExpiresAt("tomorrow", now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
    expect(parseExpiresAt(12345, now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
    expect(parseExpiresAt(true, now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
    expect(parseExpiresAt({}, now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
    expect(parseExpiresAt([], now)).toEqual({
      ok: false,
      error: "Invalid expiration timestamp",
    });
  });
});
