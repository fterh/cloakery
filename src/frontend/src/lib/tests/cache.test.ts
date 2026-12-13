// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ALIASES_CACHE_KEY,
  type CachedAlias,
  type CachedUser,
  clearCache,
  getCachedAliases,
  getCachedUser,
  setCachedAliases,
  setCachedUser,
  USER_CACHE_KEY,
} from "../cache";

describe("frontend localStorage cache helper", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("round-trips valid user and alias list objects and clears both keys", () => {
    const user: CachedUser = {
      id: "user-1",
      username: "alice",
      email: "alice@example.com",
    };
    const aliases: CachedAlias[] = [
      {
        id: "alias-1",
        alias: "shopping",
        description: "Retail",
        is_active: true,
        emails_forwarded: 4,
        spam_blocked: 1,
        created_at: "2026-06-01T00:00:00.000Z",
      },
    ];

    setCachedUser(user);
    setCachedAliases(aliases);

    expect(getCachedUser()).toEqual(user);
    expect(getCachedAliases()).toEqual(aliases);

    clearCache();

    expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();
    expect(localStorage.getItem(ALIASES_CACHE_KEY)).toBeNull();
    expect(getCachedUser()).toBeNull();
    expect(getCachedAliases()).toBeNull();
  });

  it("clears corrupted JSON entries and returns null", () => {
    localStorage.setItem(USER_CACHE_KEY, "{not valid json");
    localStorage.setItem(ALIASES_CACHE_KEY, "[broken");

    expect(getCachedUser()).toBeNull();
    expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();

    expect(getCachedAliases()).toBeNull();
    expect(localStorage.getItem(ALIASES_CACHE_KEY)).toBeNull();
  });

  it("clears valid JSON entries with invalid shapes and returns null", () => {
    localStorage.setItem(USER_CACHE_KEY, JSON.stringify({ id: 123 }));
    expect(getCachedUser()).toBeNull();
    expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();

    localStorage.setItem(
      USER_CACHE_KEY,
      JSON.stringify({
        id: "u1",
        username: "a",
        email: "a@b.com",
        emailDomain: 42,
      }),
    );
    expect(getCachedUser()).toBeNull();
    expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();

    localStorage.setItem(ALIASES_CACHE_KEY, JSON.stringify({ not: "array" }));
    expect(getCachedAliases()).toBeNull();
    expect(localStorage.getItem(ALIASES_CACHE_KEY)).toBeNull();

    localStorage.setItem(
      ALIASES_CACHE_KEY,
      JSON.stringify([{ id: "a1", alias: "shop" }]),
    );
    expect(getCachedAliases()).toBeNull();
    expect(localStorage.getItem(ALIASES_CACHE_KEY)).toBeNull();
  });

  it("degrades gracefully when localStorage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    expect(() =>
      setCachedUser({ id: "u1", username: "a", email: "a@b.com" }),
    ).not.toThrow();
    expect(() => setCachedAliases([])).not.toThrow();
    expect(getCachedUser()).toBeNull();
    expect(getCachedAliases()).toBeNull();
    expect(() => clearCache()).not.toThrow();
  });

  it("supports optional expires_at as ISO string, null, or omitted, and rejects invalid expires_at", () => {
    const aliases: CachedAlias[] = [
      {
        id: "alias-exp",
        alias: "promo",
        description: null,
        is_active: true,
        expires_at: "2026-12-20T23:59:00.000Z",
        created_at: "2026-06-01T00:00:00.000Z",
      },
      {
        id: "alias-null",
        alias: "perm",
        description: null,
        is_active: true,
        expires_at: null,
        created_at: "2026-06-01T00:00:00.000Z",
      },
      {
        id: "alias-omitted",
        alias: "legacy",
        description: null,
        is_active: true,
        created_at: "2026-06-01T00:00:00.000Z",
      },
    ];

    setCachedAliases(aliases);
    expect(getCachedAliases()).toEqual(aliases);

    localStorage.setItem(
      ALIASES_CACHE_KEY,
      JSON.stringify([
        {
          id: "alias-bad",
          alias: "bad",
          description: null,
          is_active: true,
          expires_at: 12345,
          created_at: "2026-06-01T00:00:00.000Z",
        },
      ]),
    );
    expect(getCachedAliases()).toBeNull();
    expect(localStorage.getItem(ALIASES_CACHE_KEY)).toBeNull();
  });
});
