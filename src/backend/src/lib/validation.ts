const ALIAS_REGEX = /^(?=[a-z0-9_-]{1,64}$)[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const USERNAME_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;
const DOMAIN_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const TLD_REGEX = /^[a-z]{2,}$/i;

const hasWhitespaceOrControlChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
};

/** Validates an email alias local-part (1-64 lowercase alphanumeric, single '-' or '_' separators). */
export const isValidAlias = (alias: string): boolean => {
  return ALIAS_REGEX.test(alias);
};

/** Validates a DNS-safe RFC 1123 username label matching users.username VARCHAR(50). */
export const isValidUsername = (username: string): boolean => {
  return USERNAME_REGEX.test(username);
};

/** Validates standard email syntax and DNS-safe domain labels. */
export const isValidEmail = (email: string): boolean => {
  if (
    email.length === 0 ||
    email.length > 255 ||
    hasWhitespaceOrControlChar(email)
  ) {
    return false;
  }

  const parts = email.split("@");
  if (parts.length !== 2) {
    return false;
  }

  const [localPart, domain] = parts;
  if (!localPart || !domain) {
    return false;
  }

  if (
    localPart.length > 64 ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    localPart.includes("..")
  ) {
    return false;
  }

  if (domain.length > 253 || !domain.includes(".")) {
    return false;
  }

  const labels = domain.split(".");
  if (labels.some((label) => !DOMAIN_LABEL_REGEX.test(label))) {
    return false;
  }

  const tld = labels[labels.length - 1];
  return tld !== undefined && TLD_REGEX.test(tld);
};

const ISO_EXPIRES_AT_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|([+-])(\d{2}):(\d{2}))$/;

export type ParseExpiresAtResult =
  | { ok: true; value: Date | null | undefined }
  | { ok: false; error: string };

/** Parses an optional ISO-8601 expiration timestamp with explicit timezone, distinguishing undefined vs null. */
export const parseExpiresAt = (
  value: unknown,
  now: Date = new Date(),
): ParseExpiresAtResult => {
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string" || value.length === 0) {
    return { ok: false, error: "Invalid expiration timestamp" };
  }

  const match = ISO_EXPIRES_AT_REGEX.exec(value);
  if (!match) {
    return { ok: false, error: "Invalid expiration timestamp" };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  const tz = match[7];

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return { ok: false, error: "Invalid expiration timestamp" };
  }
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day
  ) {
    return { ok: false, error: "Invalid expiration timestamp" };
  }

  if (hour > 23 || minute > 59 || second > 59) {
    return { ok: false, error: "Invalid expiration timestamp" };
  }

  if (tz !== "Z") {
    const offsetHour = Number(match[9]);
    const offsetMinute = Number(match[10]);
    if (
      offsetMinute > 59 ||
      offsetHour > 14 ||
      (offsetHour === 14 && offsetMinute !== 0)
    ) {
      return { ok: false, error: "Invalid expiration timestamp" };
    }
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return { ok: false, error: "Invalid expiration timestamp" };
  }

  if (date.getTime() <= now.getTime()) {
    return { ok: false, error: "Expiration time must be in the future" };
  }

  return { ok: true, value: date };
};
