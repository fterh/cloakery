import { isValidAlias } from "../aliases/index.js";

export const MAX_LOCAL_PART_LENGTH = 64;

export interface InboundRecipient {
  alias: string;
  username: string;
}

export interface EncodedReplyTo {
  address: string;
  exceedsLocalPartLimit: boolean;
}

const stripAngleBrackets = (value: string): string => {
  const trimmed = value.trim();
  if (trimmed.startsWith("<") && trimmed.endsWith(">")) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
};

export const sanitizeHeaderValue = (value: string): string => {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0 || code === 10 || code === 13) {
      out += " ";
    } else {
      out += value[i];
    }
  }
  return out.replace(/\s+/g, " ").trim();
};

const hasNonAscii = (value: string): boolean => {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
      return true;
    }
  }
  return false;
};

export const parseInboundRecipient = (
  recipient: string,
  emailDomain: string,
): InboundRecipient | null => {
  const normalized = stripAngleBrackets(recipient).toLowerCase();
  const parts = normalized.split("@");
  if (parts.length !== 2) {
    return null;
  }

  const [localPart, domainPart] = parts;
  if (!localPart || !domainPart) {
    return null;
  }

  // Local-parts containing "+" are reserved for Phase 6 outbound replies.
  if (localPart.includes("+") || !isValidAlias(localPart)) {
    return null;
  }

  const baseDomain = emailDomain.trim().toLowerCase().replace(/^\.+/, "");
  if (!baseDomain || !domainPart.endsWith(`.${baseDomain}`)) {
    return null;
  }

  const username = domainPart.slice(0, -(baseDomain.length + 1));
  if (
    !username ||
    username.includes(".") ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(username)
  ) {
    return null;
  }

  return { alias: localPart, username };
};

const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

export const encodeStatelessSender = (senderEmail: string): string => {
  const bytes = Buffer.from(senderEmail.trim().toLowerCase(), "utf8");
  let bits = 0;
  let value = 0;
  let encoded = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      encoded += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    encoded += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return encoded;
};

export const decodeStatelessSender = (encoded: string): string => {
  const normalized = encoded.trim().toLowerCase();
  const mod = normalized.length % 8;
  if (normalized.length === 0 || mod === 1 || mod === 3 || mod === 6) {
    throw new Error("Invalid stateless sender encoding");
  }

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const ch of normalized) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error("Invalid stateless sender encoding");
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  return Buffer.from(bytes).toString("utf8");
};

export const encodeReplyTo = (params: {
  alias: string;
  username: string;
  emailDomain: string;
  senderEmail: string;
}): EncodedReplyTo => {
  const cleanDomain = params.emailDomain
    .trim()
    .toLowerCase()
    .replace(/^\.+/, "");
  const localPart = `${params.alias}+${encodeStatelessSender(params.senderEmail)}`;

  return {
    address: `${localPart}@${params.username}.${cleanDomain}`,
    exceedsLocalPartLimit: localPart.length > MAX_LOCAL_PART_LENGTH,
  };
};

export const formatForwardFrom = (
  originalFrom:
    | { name?: string | undefined; address?: string | undefined }
    | undefined,
  fallbackSender: string,
  aliasAddress: string,
): string => {
  const sanitizedFromAddr = originalFrom?.address
    ? sanitizeHeaderValue(originalFrom.address)
    : "";
  const sanitizedFallback = sanitizeHeaderValue(fallbackSender);
  const senderAddr = sanitizedFromAddr || sanitizedFallback || "unknown";

  const sanitizedName = originalFrom?.name
    ? sanitizeHeaderValue(originalFrom.name)
    : "";

  const display =
    sanitizedName && sanitizedName.toLowerCase() !== senderAddr.toLowerCase()
      ? `${sanitizedName} (${senderAddr})`
      : senderAddr;

  const formattedDisplay = hasNonAscii(display)
    ? `=?UTF-8?B?${Buffer.from(display, "utf8").toString("base64")}?=`
    : `"${display.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

  return `${formattedDisplay} <${sanitizeHeaderValue(aliasAddress)}>`;
};
