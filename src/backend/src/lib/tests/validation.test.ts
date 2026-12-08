import { describe, expect, it } from "vitest";
import { isValidAlias, isValidEmail, isValidUsername } from "../validation.js";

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
