export const MAX_TIMEOUT_MS = 2_147_483_647;

export const EXPIRATION_TOOLTIP_TEXT =
  "Expires at 23:59 on the selected date in the selected timezone";

const FALLBACK_TIME_ZONES = [
  "UTC",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

const DATE_INPUT_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface TimeZoneOption {
  value: string;
  label: string;
}

export type ParseExpirationDateResult =
  | { ok: true; iso: string }
  | { ok: false; error: string };

/** Returns the browser's detected IANA timezone, falling back to UTC. */
export const getLocalTimeZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

const getOffsetLabel = (timeZone: string, referenceDate: Date): string => {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "shortOffset",
    }).formatToParts(referenceDate);
    const offset = parts.find((p) => p.type === "timeZoneName")?.value;
    if (!offset) return "UTC";
    return offset.replace(/^GMT/, "UTC");
  } catch {
    return "UTC";
  }
};

/** Returns sorted IANA timezone options with the local timezone and UTC pinned first. */
export const getSupportedTimeZones = (
  localTz: string = getLocalTimeZone(),
  referenceDate: Date = new Date(),
): TimeZoneOption[] => {
  const intlWithSupportedValues = Intl as unknown as {
    supportedValuesOf?: (key: string) => string[];
  };

  let rawZones: string[];
  try {
    rawZones =
      typeof intlWithSupportedValues.supportedValuesOf === "function"
        ? intlWithSupportedValues.supportedValuesOf("timeZone")
        : FALLBACK_TIME_ZONES;
  } catch {
    rawZones = FALLBACK_TIME_ZONES;
  }

  const others = Array.from(new Set(rawZones))
    .filter((tz) => tz !== localTz && tz !== "UTC")
    .sort((a, b) => a.localeCompare(b));

  const ordered = [localTz];
  if (localTz !== "UTC") {
    ordered.push("UTC");
  }
  ordered.push(...others);

  return ordered.map((tz) => {
    const offset = getOffsetLabel(tz, referenceDate);
    const localSuffix = tz === localTz ? " · Local" : "";
    return {
      value: tz,
      label: `${tz} (${offset})${localSuffix}`,
    };
  });
};

const getPartNumber = (
  parts: Intl.DateTimeFormatPart[],
  type: Intl.DateTimeFormatPartTypes,
): number => {
  const value = parts.find((p) => p.type === type)?.value;
  return value ? Number(value) : Number.NaN;
};

const formatDatePartsInTimeZone = (date: Date, timeZone: string): string => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;

  if (!year || !month || !day) {
    return "";
  }
  return `${year}-${month}-${day}`;
};

/** Returns today's YYYY-MM-DD calendar date in the specified IANA timezone. */
export const getTodayDateInTimeZone = (
  timeZone: string,
  now: Date = new Date(),
): string => {
  try {
    return formatDatePartsInTimeZone(now, timeZone);
  } catch {
    return formatDatePartsInTimeZone(now, "UTC");
  }
};

const getWallClockUtcMs = (epochMs: number, timeZone: string): number => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(epochMs));

  const year = getPartNumber(parts, "year");
  const month = getPartNumber(parts, "month");
  const day = getPartNumber(parts, "day");
  const rawHour = getPartNumber(parts, "hour");
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = getPartNumber(parts, "minute");
  const second = getPartNumber(parts, "second");

  return Date.UTC(year, month - 1, day, hour, minute, second);
};

/** Converts a YYYY-MM-DD date at 23:59:00 in the given IANA timezone to a future UTC ISO-8601 string. */
export const parseExpirationDateInTimeZone = (
  dateStr: string,
  timeZone: string,
  now: Date = new Date(),
): ParseExpirationDateResult => {
  const match = DATE_INPUT_REGEX.exec(dateStr);
  if (!match) {
    return { ok: false, error: "Invalid expiration date" };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return { ok: false, error: "Invalid expiration date" };
  }

  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    return { ok: false, error: "Invalid expiration date" };
  }

  const targetWallMs = Date.UTC(year, month - 1, day, 23, 59, 0);
  let guessMs = targetWallMs;

  try {
    for (let i = 0; i < 2; i++) {
      const wallMs = getWallClockUtcMs(guessMs, timeZone);
      guessMs -= wallMs - targetWallMs;
    }

    if (getWallClockUtcMs(guessMs, timeZone) !== targetWallMs) {
      return {
        ok: false,
        error: `23:59 does not exist on ${dateStr} in ${timeZone}`,
      };
    }
  } catch {
    return { ok: false, error: "Invalid timezone" };
  }

  if (guessMs <= now.getTime()) {
    return { ok: false, error: "Expiration date must be in the future" };
  }

  return { ok: true, iso: new Date(guessMs).toISOString() };
};

/** Converts a UTC ISO-8601 timestamp to a YYYY-MM-DD date string in the specified IANA timezone. */
export const formatIsoToDateInput = (iso: string, timeZone: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  try {
    return formatDatePartsInTimeZone(date, timeZone);
  } catch {
    return "";
  }
};

/** Formats an expiration ISO timestamp for display in the local (or specified) timezone. */
export const formatExpirationForDisplay = (
  iso: string,
  timeZone?: string,
): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
};

/** Returns true if the alias has a valid expiration timestamp at or before nowMs. */
export const isAliasExpired = (
  expiresAt: string | null | undefined,
  nowMs: number = Date.now(),
): boolean => {
  if (!expiresAt) return false;
  const ms = Date.parse(expiresAt);
  return !Number.isNaN(ms) && ms <= nowMs;
};

/** Filters out aliases whose expiration timestamp has passed. */
export const filterUnexpiredAliases = <
  T extends { expires_at?: string | null },
>(
  aliases: T[],
  nowMs: number = Date.now(),
): T[] => aliases.filter((a) => !isAliasExpired(a.expires_at, nowMs));

/** Returns the milliseconds until the earliest upcoming alias expiration, capped for setTimeout safety. */
export const getNextExpirationDelayMs = (
  aliases: { expires_at?: string | null }[],
  nowMs: number = Date.now(),
): number | null => {
  let earliestMs: number | null = null;
  for (const alias of aliases) {
    if (!alias.expires_at) continue;
    const ms = Date.parse(alias.expires_at);
    if (Number.isNaN(ms) || ms <= nowMs) continue;
    if (earliestMs === null || ms < earliestMs) {
      earliestMs = ms;
    }
  }
  if (earliestMs === null) return null;
  return Math.min(earliestMs - nowMs, MAX_TIMEOUT_MS);
};
