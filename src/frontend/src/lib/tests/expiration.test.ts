import { describe, expect, it } from "vitest";
import {
  filterUnexpiredAliases,
  formatExpirationForDisplay,
  formatIsoToDateInput,
  getNextExpirationDelayMs,
  getSupportedTimeZones,
  getTodayDateInTimeZone,
  isAliasExpired,
  MAX_TIMEOUT_MS,
  parseExpirationDateInTimeZone,
} from "../expiration";

describe("frontend expiration utilities", () => {
  describe("parseExpirationDateInTimeZone", () => {
    const winterNow = new Date("2026-12-13T06:00:00.000Z");

    it("resolves YYYY-MM-DD to 23:59:00 in UTC, positive, negative, and half-hour timezones", () => {
      expect(
        parseExpirationDateInTimeZone("2026-12-20", "UTC", winterNow),
      ).toEqual({
        ok: true,
        iso: "2026-12-20T23:59:00.000Z",
      });

      // Asia/Singapore is UTC+8 -> 23:59 SGT = 15:59 UTC same day
      expect(
        parseExpirationDateInTimeZone(
          "2026-12-20",
          "Asia/Singapore",
          winterNow,
        ),
      ).toEqual({
        ok: true,
        iso: "2026-12-20T15:59:00.000Z",
      });

      // America/New_York in winter (EST, UTC-5) -> 23:59 EST = 04:59 UTC next day
      expect(
        parseExpirationDateInTimeZone(
          "2026-12-20",
          "America/New_York",
          winterNow,
        ),
      ).toEqual({
        ok: true,
        iso: "2026-12-21T04:59:00.000Z",
      });

      // America/New_York in summer (EDT, UTC-4) -> 23:59 EDT = 03:59 UTC next day
      const summerNow = new Date("2026-07-01T00:00:00.000Z");
      expect(
        parseExpirationDateInTimeZone(
          "2026-07-10",
          "America/New_York",
          summerNow,
        ),
      ).toEqual({
        ok: true,
        iso: "2026-07-11T03:59:00.000Z",
      });

      // Asia/Kolkata is UTC+5:30 -> 23:59 IST = 18:29 UTC same day
      expect(
        parseExpirationDateInTimeZone("2026-12-20", "Asia/Kolkata", winterNow),
      ).toEqual({
        ok: true,
        iso: "2026-12-20T18:29:00.000Z",
      });
    });

    it("handles today boundary before, at, and after 23:59 in selected timezone", () => {
      // 23:58:59 SGT = 15:58:59 UTC -> 23:59 SGT is 1s in the future
      expect(
        parseExpirationDateInTimeZone(
          "2026-12-13",
          "Asia/Singapore",
          new Date("2026-12-13T15:58:59.000Z"),
        ),
      ).toEqual({
        ok: true,
        iso: "2026-12-13T15:59:00.000Z",
      });

      // Exactly 23:59:00 SGT -> rejected
      expect(
        parseExpirationDateInTimeZone(
          "2026-12-13",
          "Asia/Singapore",
          new Date("2026-12-13T15:59:00.000Z"),
        ),
      ).toEqual({
        ok: false,
        error: "Expiration date must be in the future",
      });

      // Yesterday in UTC -> rejected even though it might still be yesterday in -12? No, in UTC it's past
      expect(
        parseExpirationDateInTimeZone(
          "2026-12-12",
          "UTC",
          new Date("2026-12-13T00:00:00.000Z"),
        ),
      ).toEqual({
        ok: false,
        error: "Expiration date must be in the future",
      });

      // Same UTC instant (16:30 UTC Dec 13 = 00:30 Dec 14 in SGT, 11:30 Dec 13 in NYC):
      // Dec 13 in SGT is already past 23:59 SGT, while Dec 13 in NYC is still future!
      const crossMidnight = new Date("2026-12-13T16:30:00.000Z");
      expect(
        parseExpirationDateInTimeZone(
          "2026-12-13",
          "Asia/Singapore",
          crossMidnight,
        ),
      ).toEqual({
        ok: false,
        error: "Expiration date must be in the future",
      });
      expect(
        parseExpirationDateInTimeZone(
          "2026-12-13",
          "America/New_York",
          crossMidnight,
        ),
      ).toEqual({
        ok: true,
        iso: "2026-12-14T04:59:00.000Z",
      });
    });

    it("rejects malformed dates, impossible calendar days, and invalid timezones", () => {
      expect(parseExpirationDateInTimeZone("", "UTC", winterNow)).toEqual({
        ok: false,
        error: "Invalid expiration date",
      });
      expect(
        parseExpirationDateInTimeZone("2026-02-30", "UTC", winterNow),
      ).toEqual({
        ok: false,
        error: "Invalid expiration date",
      });
      expect(
        parseExpirationDateInTimeZone("2026/12/20", "UTC", winterNow),
      ).toEqual({
        ok: false,
        error: "Invalid expiration date",
      });
      expect(
        parseExpirationDateInTimeZone("2026-12-20", "Mars/Olympus", winterNow),
      ).toEqual({
        ok: false,
        error: "Invalid timezone",
      });
    });
  });

  describe("getTodayDateInTimeZone & formatIsoToDateInput", () => {
    it("computes today accurately across timezone boundaries", () => {
      const instant = new Date("2026-12-13T20:00:00.000Z");
      expect(getTodayDateInTimeZone("UTC", instant)).toBe("2026-12-13");
      expect(getTodayDateInTimeZone("Asia/Singapore", instant)).toBe(
        "2026-12-14",
      );
      expect(getTodayDateInTimeZone("America/Los_Angeles", instant)).toBe(
        "2026-12-13",
      );
    });

    it("round-trips UTC ISO timestamps to YYYY-MM-DD in target timezone", () => {
      // 2026-12-21T04:59:00Z is Dec 20 23:59 in America/New_York and Dec 21 in UTC
      const iso = "2026-12-21T04:59:00.000Z";
      expect(formatIsoToDateInput(iso, "America/New_York")).toBe("2026-12-20");
      expect(formatIsoToDateInput(iso, "UTC")).toBe("2026-12-21");
      expect(formatIsoToDateInput("not-a-date", "UTC")).toBe("");
      expect(formatIsoToDateInput(iso, "Invalid/Zone")).toBe("");
    });

    it("formats expiration timestamp for display", () => {
      const formatted = formatExpirationForDisplay(
        "2026-12-20T15:59:00.000Z",
        "UTC",
      );
      expect(formatted).toContain("2026");
      expect(formatted).toContain("UTC");
      expect(formatExpirationForDisplay("invalid")).toBe("");
    });
  });

  describe("getSupportedTimeZones", () => {
    it("pins local timezone and UTC first without duplicates", () => {
      const options = getSupportedTimeZones("Asia/Singapore");
      expect(options[0]?.value).toBe("Asia/Singapore");
      expect(options[0]?.label).toContain("Local");
      expect(options[1]?.value).toBe("UTC");
      expect(new Set(options.map((o) => o.value)).size).toBe(options.length);

      const utcLocalOptions = getSupportedTimeZones("UTC");
      expect(utcLocalOptions[0]?.value).toBe("UTC");
      expect(utcLocalOptions[1]?.value).not.toBe("UTC");
    });
  });

  describe("optimistic filtering & timer helpers", () => {
    const nowMs = Date.parse("2026-12-13T10:00:00.000Z");

    it("detects expired timestamps including exact boundary", () => {
      expect(isAliasExpired(null, nowMs)).toBe(false);
      expect(isAliasExpired(undefined, nowMs)).toBe(false);
      expect(isAliasExpired("2026-12-13T09:59:59.999Z", nowMs)).toBe(true);
      expect(isAliasExpired("2026-12-13T10:00:00.000Z", nowMs)).toBe(true);
      expect(isAliasExpired("2026-12-13T10:00:00.001Z", nowMs)).toBe(false);
    });

    it("filters out expired aliases while retaining permanent and future aliases", () => {
      const input = [
        { id: "perm-null", expires_at: null },
        { id: "perm-undef" },
        { id: "expired", expires_at: "2026-12-13T09:00:00.000Z" },
        { id: "boundary", expires_at: "2026-12-13T10:00:00.000Z" },
        { id: "future", expires_at: "2026-12-13T10:05:00.000Z" },
      ];
      expect(filterUnexpiredAliases(input, nowMs).map((a) => a.id)).toEqual([
        "perm-null",
        "perm-undef",
        "future",
      ]);
    });

    it("computes earliest upcoming expiration delay and caps at MAX_TIMEOUT_MS", () => {
      expect(getNextExpirationDelayMs([], nowMs)).toBeNull();
      expect(
        getNextExpirationDelayMs(
          [{ expires_at: null }, { expires_at: "2026-12-13T09:00:00.000Z" }],
          nowMs,
        ),
      ).toBeNull();

      expect(
        getNextExpirationDelayMs(
          [
            { expires_at: "2026-12-13T10:10:00.000Z" },
            { expires_at: "2026-12-13T10:02:00.000Z" },
            { expires_at: "2026-12-13T09:59:00.000Z" },
          ],
          nowMs,
        ),
      ).toBe(120_000);

      expect(
        getNextExpirationDelayMs(
          [{ expires_at: "2027-06-01T00:00:00.000Z" }],
          nowMs,
        ),
      ).toBe(MAX_TIMEOUT_MS);
    });
  });
});
