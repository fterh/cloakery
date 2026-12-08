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
