export interface CachedUser {
  id: string;
  username: string;
  email: string;
  emailDomain?: string;
}

export interface CachedAlias {
  id: string;
  alias: string;
  description: string | null;
  is_active: boolean;
  emails_forwarded?: number;
  spam_blocked?: number;
  expires_at?: string | null;
  created_at: string;
}

export const USER_CACHE_KEY = "cloakery:user";
export const ALIASES_CACHE_KEY = "cloakery:aliases";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isValidUser = (value: unknown): value is CachedUser => {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.username === "string" &&
    typeof value.email === "string" &&
    (value.emailDomain === undefined || typeof value.emailDomain === "string")
  );
};

const isValidAlias = (value: unknown): value is CachedAlias => {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.alias === "string" &&
    (value.description === null || typeof value.description === "string") &&
    typeof value.is_active === "boolean" &&
    typeof value.created_at === "string" &&
    (value.emails_forwarded === undefined ||
      typeof value.emails_forwarded === "number") &&
    (value.spam_blocked === undefined ||
      typeof value.spam_blocked === "number") &&
    (value.expires_at === undefined ||
      value.expires_at === null ||
      typeof value.expires_at === "string")
  );
};

const isValidAliasList = (value: unknown): value is CachedAlias[] =>
  Array.isArray(value) && value.every(isValidAlias);

const safeGetItem = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const safeSetItem = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or security errors
  }
};

const safeRemoveItem = (key: string): void => {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage access errors
  }
};

const readValidatedJson = <T>(
  key: string,
  validator: (value: unknown) => value is T,
): T | null => {
  const raw = safeGetItem(key);
  if (raw === null) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (validator(parsed)) {
      return parsed;
    }
  } catch {
    // Corrupted JSON falls through to cache removal
  }

  safeRemoveItem(key);
  return null;
};

/** Reads the cached authenticated user from localStorage, clearing corrupted entries. */
export const getCachedUser = (): CachedUser | null =>
  readValidatedJson(USER_CACHE_KEY, isValidUser);

/** Persists the authenticated user to localStorage. */
export const setCachedUser = (user: CachedUser): void => {
  safeSetItem(USER_CACHE_KEY, JSON.stringify(user));
};

/** Reads the cached alias list from localStorage, clearing corrupted entries. */
export const getCachedAliases = (): CachedAlias[] | null =>
  readValidatedJson(ALIASES_CACHE_KEY, isValidAliasList);

/** Persists the alias list to localStorage. */
export const setCachedAliases = (aliases: CachedAlias[]): void => {
  safeSetItem(ALIASES_CACHE_KEY, JSON.stringify(aliases));
};

/** Clears all cached frontend state from localStorage. */
export const clearCache = (): void => {
  safeRemoveItem(USER_CACHE_KEY);
  safeRemoveItem(ALIASES_CACHE_KEY);
};
