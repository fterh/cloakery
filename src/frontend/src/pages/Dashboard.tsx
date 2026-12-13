import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../lib/AuthContext";
import {
  generateUniqueAlias,
  hasAliasConflict,
  normalizeAliasInput,
} from "../lib/aliases";
import {
  type CachedAlias,
  getCachedAliases,
  setCachedAliases,
} from "../lib/cache";
import {
  EXPIRATION_TOOLTIP_TEXT,
  filterUnexpiredAliases,
  formatExpirationForDisplay,
  formatIsoToDateInput,
  getLocalTimeZone,
  getNextExpirationDelayMs,
  getSupportedTimeZones,
  getTodayDateInTimeZone,
  parseExpirationDateInTimeZone,
  type TimeZoneOption,
} from "../lib/expiration";

type Alias = CachedAlias;

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803d]/40 dark:focus-visible:ring-[#4cc38a]/40";

interface ExpirationFieldsProps {
  idPrefix: string;
  dateAriaLabel: string;
  timeZoneAriaLabel: string;
  dateValue: string;
  timeZone: string;
  timeZoneOptions: TimeZoneOption[];
  disabled: boolean;
  onDateChange: (value: string) => void;
  onTimeZoneChange: (value: string) => void;
  onClear: () => void;
  validationError: string | null;
  previewIso: string | null;
}

const ExpirationFields = ({
  idPrefix,
  dateAriaLabel,
  timeZoneAriaLabel,
  dateValue,
  timeZone,
  timeZoneOptions,
  disabled,
  onDateChange,
  onTimeZoneChange,
  onClear,
  validationError,
  previewIso,
}: ExpirationFieldsProps) => {
  const inputId = `${idPrefix}-expiration-date`;
  const tooltipId = `${idPrefix}-expiration-tooltip`;
  const minDate = getTodayDateInTimeZone(timeZone);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <label
          htmlFor={inputId}
          className="text-xs text-[#737373] dark:text-[#85858b]"
        >
          Expiration date (optional)
        </label>
        <div className="relative inline-flex items-center group">
          <button
            type="button"
            aria-label={EXPIRATION_TOOLTIP_TEXT}
            aria-describedby={tooltipId}
            title={EXPIRATION_TOOLTIP_TEXT}
            className={`inline-flex items-center justify-center rounded text-[#737373] dark:text-[#85858b] hover:text-[#171717] dark:hover:text-[#ededed] transition-colors cursor-help ${FOCUS_RING}`}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M12 16v-4" />
              <path d="M12 8h.01" />
            </svg>
          </button>
          <span
            id={tooltipId}
            role="tooltip"
            className="pointer-events-none invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 transition-opacity absolute left-1/2 -translate-x-1/2 bottom-full mb-2 z-20 w-60 rounded-lg border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] bg-[#171717] dark:bg-[#232325] px-2.5 py-2 text-xs leading-snug text-white dark:text-[#ededed] shadow-sm"
          >
            {EXPIRATION_TOOLTIP_TEXT}
          </span>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <input
            id={inputId}
            type="date"
            aria-label={dateAriaLabel}
            min={minDate}
            value={dateValue}
            onChange={(e) => onDateChange(e.target.value)}
            disabled={disabled}
            className={`flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#f4f4f5] dark:bg-[#232325] border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] font-mono text-xs text-[#171717] dark:text-[#ededed] disabled:opacity-50 transition-colors ${FOCUS_RING}`}
          />
          {dateValue && (
            <button
              type="button"
              onClick={onClear}
              disabled={disabled}
              className={`h-9 px-2.5 rounded-lg border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] bg-[#f4f4f5] dark:bg-[#232325] hover:bg-[#171717]/[0.08] dark:hover:bg-[#ededed]/[0.1] disabled:opacity-50 text-xs font-medium text-[#525252] dark:text-[#a1a1a6] transition-colors shrink-0 cursor-pointer ${FOCUS_RING}`}
            >
              Clear
            </button>
          )}
        </div>
        <select
          aria-label={timeZoneAriaLabel}
          value={timeZone}
          onChange={(e) => onTimeZoneChange(e.target.value)}
          disabled={disabled}
          className={`w-full sm:w-56 h-9 px-2.5 rounded-lg bg-[#f4f4f5] dark:bg-[#232325] border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] text-xs text-[#171717] dark:text-[#ededed] disabled:opacity-50 transition-colors ${FOCUS_RING}`}
        >
          {timeZoneOptions.map((tz) => (
            <option key={tz.value} value={tz.value}>
              {tz.label}
            </option>
          ))}
        </select>
      </div>

      {validationError ? (
        <p className="text-xs text-[#dc2626] dark:text-[#e5484d]">
          {validationError}
        </p>
      ) : (
        previewIso && (
          <p className="text-xs font-mono text-[#737373] dark:text-[#85858b]">
            Expires {formatExpirationForDisplay(previewIso)}
          </p>
        )
      )}
    </div>
  );
};

export const Dashboard = () => {
  const { user } = useAuth();
  const emailDomain = user?.emailDomain || "cloakery.io";
  const [initialCachedAliases] = useState<Alias[] | null>(() =>
    getCachedAliases(),
  );
  const [aliases, setAliases] = useState<Alias[]>(
    () => initialCachedAliases ?? [],
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(() => initialCachedAliases === null);
  const localTimeZone = useMemo(() => getLocalTimeZone(), []);
  const timeZoneOptions = useMemo(
    () => getSupportedTimeZones(localTimeZone),
    [localTimeZone],
  );
  const [newAliasName, setNewAliasName] = useState("");
  const [newAliasDesc, setNewAliasDesc] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [newExpiresDate, setNewExpiresDate] = useState("");
  const [newTimeZone, setNewTimeZone] = useState(localTimeZone);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [togglingIds, setTogglingIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingIds, setDeletingIds] = useState<Record<string, boolean>>({});
  const [editingAliasId, setEditingAliasId] = useState<string | null>(null);
  const [editingDesc, setEditingDesc] = useState("");
  const [editingExpiresDate, setEditingExpiresDate] = useState("");
  const [editingTimeZone, setEditingTimeZone] = useState(localTimeZone);
  const [isEditingExpiryDirty, setIsEditingExpiryDirty] = useState(false);
  const [isSavingDesc, setIsSavingDesc] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [copiedAliasId, setCopiedAliasId] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<{
    aliasId: string;
    message: string;
  } | null>(null);
  const hasInitializedAliasRef = useRef(false);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current !== null) {
        clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  const fetchAliases = useCallback(async (): Promise<Alias[] | null> => {
    try {
      const resp = await fetch("/aliases");
      if (resp.ok) {
        const data: Alias[] = await resp.json();
        setNowMs(Date.now());
        setAliases(data);
        setCachedAliases(data);
        return data;
      }
    } catch (err) {
      console.error("Failed to fetch aliases", err);
    } finally {
      setLoading(false);
    }
    return null;
  }, []);

  useEffect(() => {
    void (async () => {
      const data = await fetchAliases();
      if (!hasInitializedAliasRef.current) {
        hasInitializedAliasRef.current = true;
        const activeList = filterUnexpiredAliases(data ?? [], Date.now());
        const slug = generateUniqueAlias(activeList.map((a) => a.alias));
        if (slug) {
          setNewAliasName(slug);
        }
      }
    })();
  }, [fetchAliases]);

  const newExpiryValidation = useMemo(() => {
    if (!newExpiresDate) return null;
    return parseExpirationDateInTimeZone(newExpiresDate, newTimeZone);
  }, [newExpiresDate, newTimeZone]);

  const newExpiryError =
    newExpiryValidation && !newExpiryValidation.ok
      ? newExpiryValidation.error
      : null;
  const newExpiryPreviewIso = newExpiryValidation?.ok
    ? newExpiryValidation.iso
    : null;

  const editingExpiryValidation = useMemo(() => {
    if (!editingExpiresDate) return null;
    return parseExpirationDateInTimeZone(editingExpiresDate, editingTimeZone);
  }, [editingExpiresDate, editingTimeZone]);

  const editingExpiryError =
    isEditingExpiryDirty &&
    editingExpiryValidation &&
    !editingExpiryValidation.ok
      ? editingExpiryValidation.error
      : null;
  const editingExpiryPreviewIso = editingExpiryValidation?.ok
    ? editingExpiryValidation.iso
    : null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreating) return;
    setError(null);

    let resolvedExpiresAt: string | null = null;
    if (newExpiresDate) {
      const parsed = parseExpirationDateInTimeZone(newExpiresDate, newTimeZone);
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      resolvedExpiresAt = parsed.iso;
    }

    setIsCreating(true);
    try {
      const resp = await fetch("/aliases", {
        method: "POST",
        body: JSON.stringify({
          alias: newAliasName,
          description: newAliasDesc,
          expiresAt: resolvedExpiresAt,
        }),
      });
      if (resp.ok) {
        setNewAliasDesc("");
        setNewExpiresDate("");
        const updated = await fetchAliases();
        const existingNames = updated
          ? filterUnexpiredAliases(updated, Date.now()).map((a) => a.alias)
          : [...visibleAliases.map((a) => a.alias), newAliasName];
        const nextSlug = generateUniqueAlias(existingNames);
        if (nextSlug) {
          setNewAliasName(nextSlug);
        } else {
          setNewAliasName("");
          setError(
            "Failed to generate a unique alias locally. Please try again.",
          );
        }
      } else {
        const data = await resp.json();
        setError(data.error || "Failed to create alias");
      }
    } catch {
      setError("Network error");
    } finally {
      setIsCreating(false);
    }
  };

  const handleGenerate = () => {
    hasInitializedAliasRef.current = true;
    const slug = generateUniqueAlias(visibleAliases.map((a) => a.alias));

    if (slug) {
      setNewAliasName(slug);
      setError(null);
    } else {
      setError("Failed to generate a unique alias locally. Please try again.");
    }
  };

  const handleCopy = async (aliasId: string, fullEmail: string) => {
    if (copyTimeoutRef.current !== null) {
      clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = null;
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.clipboard ||
      typeof navigator.clipboard.writeText !== "function"
    ) {
      setCopiedAliasId(null);
      setCopyError({ aliasId, message: "Clipboard is unavailable" });
      return;
    }

    try {
      await navigator.clipboard.writeText(fullEmail);
      setCopyError(null);
      setCopiedAliasId(aliasId);
      copyTimeoutRef.current = setTimeout(() => {
        setCopiedAliasId((cur) => (cur === aliasId ? null : cur));
      }, 2000);
    } catch {
      setCopiedAliasId(null);
      setCopyError({ aliasId, message: "Failed to copy email address" });
    }
  };

  const handleToggle = async (id: string, currentStatus: boolean) => {
    if (togglingIds[id] || deletingIds[id]) return;
    setTogglingIds((prev) => ({ ...prev, [id]: true }));
    try {
      const resp = await fetch(`/aliases/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !currentStatus }),
      });
      if (resp.ok) {
        await fetchAliases();
      }
    } catch (err) {
      console.error("Failed to toggle", err);
    } finally {
      setTogglingIds((prev) => {
        const { [id]: _, ...rest } = prev;
        return rest;
      });
    }
  };

  const startEditing = (alias: Alias) => {
    setConfirmDeleteId(null);
    setEditingAliasId(alias.id);
    setEditingDesc(alias.description ?? "");
    setEditingExpiresDate(
      alias.expires_at
        ? formatIsoToDateInput(alias.expires_at, localTimeZone)
        : "",
    );
    setEditingTimeZone(localTimeZone);
    setIsEditingExpiryDirty(false);
    setEditError(null);
  };

  const cancelEditing = useCallback(() => {
    setEditingAliasId(null);
    setEditingDesc("");
    setEditingExpiresDate("");
    setEditingTimeZone(localTimeZone);
    setIsEditingExpiryDirty(false);
    setEditError(null);
  }, [localTimeZone]);

  const handleSaveDescription = async (id: string) => {
    if (isSavingDesc) return;
    setEditError(null);

    const payload: { description: string; expiresAt?: string | null } = {
      description: editingDesc,
    };

    if (isEditingExpiryDirty) {
      if (!editingExpiresDate) {
        payload.expiresAt = null;
      } else {
        const parsed = parseExpirationDateInTimeZone(
          editingExpiresDate,
          editingTimeZone,
        );
        if (!parsed.ok) {
          setEditError(parsed.error);
          return;
        }
        payload.expiresAt = parsed.iso;
      }
    }

    setIsSavingDesc(true);
    try {
      const resp = await fetch(`/aliases/${id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      if (resp.ok) {
        await fetchAliases();
        setEditingAliasId(null);
        setEditingDesc("");
        setEditingExpiresDate("");
        setEditingTimeZone(localTimeZone);
        setIsEditingExpiryDirty(false);
        setEditError(null);
      } else {
        let errorMessage = "Failed to update description";
        try {
          const data: { error?: string } = await resp.json();
          if (data?.error) {
            errorMessage = data.error;
          }
        } catch {
          // Empty or non-JSON error bodies (e.g. 404/500) fall back to default message
        }
        setEditError(errorMessage);
      }
    } catch {
      setEditError("Network error");
    } finally {
      setIsSavingDesc(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (deletingIds[id]) return;
    setConfirmDeleteId((cur) => (cur === id ? null : cur));
    setDeletingIds((prev) => ({ ...prev, [id]: true }));
    try {
      const resp = await fetch(`/aliases/${id}`, { method: "DELETE" });
      if (resp.ok) {
        await fetchAliases();
      }
    } catch (err) {
      console.error("Failed to delete", err);
    } finally {
      setDeletingIds((prev) => {
        const { [id]: _, ...rest } = prev;
        return rest;
      });
    }
  };

  const visibleAliases = useMemo(
    () => filterUnexpiredAliases(aliases, nowMs),
    [aliases, nowMs],
  );

  useEffect(() => {
    const delay = getNextExpirationDelayMs(aliases, nowMs);
    if (delay === null) return;
    const timer = setTimeout(() => {
      setNowMs(Date.now());
    }, delay);
    return () => clearTimeout(timer);
  }, [aliases, nowMs]);

  useEffect(() => {
    const refreshNow = () => setNowMs(Date.now());
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refreshNow();
      }
    };
    window.addEventListener("focus", refreshNow);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("focus", refreshNow);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (
      editingAliasId !== null &&
      !visibleAliases.some((a) => a.id === editingAliasId)
    ) {
      cancelEditing();
    }
    if (
      confirmDeleteId !== null &&
      !visibleAliases.some((a) => a.id === confirmDeleteId)
    ) {
      setConfirmDeleteId(null);
    }
  }, [editingAliasId, confirmDeleteId, visibleAliases, cancelEditing]);

  const activeCount = visibleAliases.filter((a) => a.is_active).length;
  const forwardedCount = visibleAliases.reduce(
    (sum, a) => sum + (a.emails_forwarded ?? 0),
    0,
  );
  const blockedCount = visibleAliases.reduce(
    (sum, a) => sum + (a.spam_blocked ?? 0),
    0,
  );
  const isConflict = hasAliasConflict(
    newAliasName,
    visibleAliases.map((a) => a.alias),
  );
  const addressSuffix = `@${user?.username}.${emailDomain}`;
  const focusRing = FOCUS_RING;
  const cardSurface =
    "rounded-2xl border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] bg-white dark:bg-[#19191b] shadow-[0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]";

  return (
    <div className="w-full text-left py-6 sm:py-10 space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl sm:text-3xl font-medium tracking-tight text-[#171717] dark:text-[#ededed]">
          Aliases
        </h1>
        <p className="text-xs font-mono text-[#737373] dark:text-[#85858b]">
          {user?.email
            ? `Forwarding to ${user.email}`
            : "Manage your cloaked email addresses"}
        </p>
      </div>

      {/* Compact 3-Column Metrics Strip */}
      <section
        aria-label="Statistics"
        className={`${cardSurface} grid grid-cols-3 divide-x divide-[#171717]/[0.07] dark:divide-[#ededed]/[0.07]`}
      >
        <div className="p-4 sm:p-5">
          <div className="text-2xl sm:text-3xl font-medium tabular-nums leading-none text-[#171717] dark:text-[#ededed]">
            {activeCount}
          </div>
          <div className="text-xs text-[#737373] dark:text-[#85858b] mt-2">
            Active Aliases
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-2xl sm:text-3xl font-medium tabular-nums leading-none text-[#171717] dark:text-[#ededed]">
            {forwardedCount}
          </div>
          <div className="text-xs text-[#737373] dark:text-[#85858b] mt-2">
            Emails Forwarded
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-2xl sm:text-3xl font-medium tabular-nums leading-none text-[#171717] dark:text-[#ededed]">
            {blockedCount}
          </div>
          <div className="text-xs text-[#737373] dark:text-[#85858b] mt-2">
            Spam Blocked
          </div>
        </div>
      </section>

      {/* Create Alias Composer */}
      <section className={`${cardSurface} p-4 sm:p-5 space-y-3`}>
        <h2 className="text-xs font-medium text-[#525252] dark:text-[#a1a1a6]">
          New alias
        </h2>

        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Alias name"
                className={`flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#f4f4f5] dark:bg-[#232325] border font-mono text-sm text-[#171717] dark:text-[#ededed] placeholder:text-[#737373] dark:placeholder:text-[#85858b] disabled:opacity-50 transition-colors ${focusRing} ${
                  isConflict
                    ? "border-red-500"
                    : "border-zinc-300 dark:border-[#ededed]/[0.08]"
                }`}
                value={newAliasName}
                onChange={(e) => {
                  hasInitializedAliasRef.current = true;
                  setNewAliasName(normalizeAliasInput(e.target.value));
                }}
                disabled={isCreating}
                required
              />
              <button
                type="button"
                onClick={handleGenerate}
                disabled={isCreating}
                aria-label="Regenerate"
                title="Regenerate alias"
                className={`h-9 px-3 rounded-lg border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] bg-[#f4f4f5] dark:bg-[#232325] hover:bg-[#171717]/[0.08] dark:hover:bg-[#ededed]/[0.1] disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium text-[#525252] dark:text-[#a1a1a6] inline-flex items-center gap-2 transition-[background-color,transform,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] cursor-pointer shrink-0 ${focusRing}`}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                  <path d="M3 3v5h5" />
                  <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                  <path d="M16 16h5v5" />
                </svg>
                <span className="hidden sm:inline">Regenerate</span>
              </button>
            </div>
            {isConflict && (
              <p className="mt-2 text-xs text-[#dc2626] dark:text-[#e5484d]">
                This alias is already taken.
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              type="text"
              placeholder="Description (optional)"
              className={`w-full sm:flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#f4f4f5] dark:bg-[#232325] border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] text-sm text-[#171717] dark:text-[#ededed] placeholder:text-[#737373] dark:placeholder:text-[#85858b] disabled:opacity-50 transition-colors ${focusRing}`}
              value={newAliasDesc}
              onChange={(e) => setNewAliasDesc(e.target.value)}
              disabled={isCreating}
            />
            <button
              type="submit"
              disabled={isConflict || isCreating || newExpiryError !== null}
              className={`w-full sm:w-auto sm:px-5 h-9 rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 transition-[background-color,transform,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] shrink-0 ${focusRing} ${
                isConflict || isCreating || newExpiryError !== null
                  ? "bg-[#171717]/10 text-[#737373] dark:bg-[#ededed]/10 dark:text-[#85858b] cursor-not-allowed"
                  : "bg-[#171717] text-white hover:bg-[#171717]/90 dark:bg-[#ededed] dark:text-[#141415] dark:hover:bg-[#ededed]/90 active:scale-[0.98] cursor-pointer"
              }`}
            >
              {isCreating ? (
                <>
                  <Spinner size={16} />
                  <span>Creating...</span>
                </>
              ) : (
                "Create"
              )}
            </button>
          </div>

          <div className="space-y-3">
            <button
              type="button"
              aria-expanded={showAdvanced}
              aria-controls="new-alias-advanced"
              onClick={() => setShowAdvanced((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 text-xs font-medium text-[#737373] dark:text-[#85858b] hover:text-[#171717] dark:hover:text-[#ededed] rounded transition-colors cursor-pointer ${focusRing}`}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className={`transition-transform ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  showAdvanced ? "rotate-90" : ""
                }`}
              >
                <polyline points="9 18 15 12 9 6" />
              </svg>
              <span>Advanced</span>
              {!showAdvanced && newExpiresDate && (
                <span className="font-mono text-[#525252] dark:text-[#a1a1a6]">
                  · Expires {newExpiresDate}
                </span>
              )}
            </button>

            {showAdvanced && (
              <div
                id="new-alias-advanced"
                className="pt-1 border-l-2 border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] pl-3"
              >
                <ExpirationFields
                  idPrefix="new"
                  dateAriaLabel="Expiration date"
                  timeZoneAriaLabel="Expiration timezone"
                  dateValue={newExpiresDate}
                  timeZone={newTimeZone}
                  timeZoneOptions={timeZoneOptions}
                  disabled={isCreating}
                  onDateChange={(value) => {
                    setNewExpiresDate(value);
                    setError(null);
                  }}
                  onTimeZoneChange={(value) => {
                    setNewTimeZone(value);
                    setError(null);
                  }}
                  onClear={() => {
                    setNewExpiresDate("");
                    setError(null);
                  }}
                  validationError={newExpiryError}
                  previewIso={newExpiryPreviewIso}
                />
              </div>
            )}
          </div>
          {error && (
            <div className="text-[#dc2626] dark:text-[#e5484d] text-xs">
              {error}
            </div>
          )}
        </form>

        <p className="pt-3 border-t border-[#171717]/[0.07] dark:border-[#ededed]/[0.07] flex items-start gap-2 text-xs leading-relaxed text-[#737373] dark:text-[#85858b]">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0 mt-0.5"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <path d="M12 16v-4" />
            <path d="M12 8h.01" />
          </svg>
          <span>
            Add{" "}
            <code className="font-mono text-[#171717] dark:text-[#ededed] bg-[#f4f4f5] dark:bg-[#232325] px-1.5 py-0.5 rounded">
              *.{emailDomain}
            </code>{" "}
            to your safe sender list to ensure forwarded emails are delivered
            correctly
          </span>
        </p>
      </section>

      {/* Alias List */}
      <section className="space-y-3">
        {loading ? (
          <div className="flex items-center justify-center gap-2 text-[#737373] dark:text-[#85858b] py-8 text-sm">
            <Spinner size={16} />
            <span>Loading...</span>
          </div>
        ) : visibleAliases.length === 0 ? (
          <div
            className={`${cardSurface} text-[#737373] dark:text-[#85858b] text-center py-10 text-sm`}
          >
            No aliases yet.
          </div>
        ) : (
          visibleAliases.map((a) => {
            const fullEmail = `${a.alias}${addressSuffix}`;
            const isCopied = copiedAliasId === a.id;
            const isToggling = Boolean(togglingIds[a.id]);
            const isConfirmingDelete = confirmDeleteId === a.id;
            const isDeleting = Boolean(deletingIds[a.id]);

            return (
              <article
                key={a.id}
                className={`${cardSurface} p-4 transition-opacity ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  a.is_active ? "" : "opacity-75"
                }`}
              >
                {/* Top Row: Relay Status Dot + Stacked Alias/Domain + Copy Button */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <span
                      className={`mt-1.5 h-1.5 w-1.5 rounded-full shrink-0 ${
                        a.is_active
                          ? "bg-[#16a34a] dark:bg-[#4cc38a]"
                          : "bg-[#737373] dark:bg-[#85858b]"
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div
                        className={`font-mono text-sm font-medium leading-5 break-all ${
                          a.is_active
                            ? "text-[#171717] dark:text-[#ededed]"
                            : "text-[#525252] dark:text-[#a1a1a6]"
                        }`}
                      >
                        {a.alias}
                      </div>
                      <div className="font-mono text-xs text-[#737373] dark:text-[#85858b] leading-4 break-all mt-1">
                        {addressSuffix}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy(a.id, fullEmail)}
                    aria-label={`Copy ${fullEmail}`}
                    title="Copy email address"
                    className={`shrink-0 inline-flex items-center justify-center gap-2 rounded-lg border transition-colors ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] cursor-pointer ${focusRing} ${
                      isCopied
                        ? "h-8 px-3 bg-[#16a34a]/10 dark:bg-[#4cc38a]/15 border-[#16a34a]/30 dark:border-[#4cc38a]/30 text-[#16a34a] dark:text-[#4cc38a]"
                        : "h-8 w-8 border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] bg-[#f4f4f5] dark:bg-[#232325] hover:bg-[#171717]/[0.08] dark:hover:bg-[#ededed]/[0.1] text-[#737373] dark:text-[#85858b] hover:text-[#171717] dark:hover:text-[#ededed]"
                    }`}
                  >
                    {isCopied ? (
                      <>
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        <span className="text-xs font-medium">Copied</span>
                      </>
                    ) : (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <rect
                          width="14"
                          height="14"
                          x="8"
                          y="8"
                          rx="2"
                          ry="2"
                        />
                        <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                      </svg>
                    )}
                  </button>
                </div>

                {copyError?.aliasId === a.id && (
                  <div
                    role="alert"
                    className="mt-2 text-xs text-[#dc2626] dark:text-[#e5484d]"
                  >
                    {copyError.message}
                  </div>
                )}

                {/* Middle Row: Description or Full-Width Inline Editor */}
                {editingAliasId === a.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveDescription(a.id);
                    }}
                    className="mt-3 w-full space-y-3"
                  >
                    <input
                      type="text"
                      aria-label="Edit description"
                      placeholder="Description (optional)"
                      value={editingDesc}
                      onChange={(e) => setEditingDesc(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") cancelEditing();
                      }}
                      disabled={isSavingDesc}
                      className={`w-full h-9 px-3 rounded-lg bg-[#f4f4f5] dark:bg-[#232325] border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] text-sm text-[#171717] dark:text-[#ededed] placeholder:text-[#737373] dark:placeholder:text-[#85858b] disabled:opacity-50 ${focusRing}`}
                    />
                    <ExpirationFields
                      idPrefix={`edit-${a.id}`}
                      dateAriaLabel="Edit expiration date"
                      timeZoneAriaLabel="Edit expiration timezone"
                      dateValue={editingExpiresDate}
                      timeZone={editingTimeZone}
                      timeZoneOptions={timeZoneOptions}
                      disabled={isSavingDesc}
                      onDateChange={(value) => {
                        setEditingExpiresDate(value);
                        setIsEditingExpiryDirty(true);
                        setEditError(null);
                      }}
                      onTimeZoneChange={(value) => {
                        setEditingTimeZone(value);
                        setIsEditingExpiryDirty(true);
                        setEditError(null);
                      }}
                      onClear={() => {
                        setEditingExpiresDate("");
                        setIsEditingExpiryDirty(true);
                        setEditError(null);
                      }}
                      validationError={editingExpiryError}
                      previewIso={editingExpiryPreviewIso}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[#dc2626] dark:text-[#e5484d] text-xs">
                        {editError}
                      </div>
                      <div className="flex items-center justify-end gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={cancelEditing}
                          disabled={isSavingDesc}
                          className={`h-8 px-3 rounded-md border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] bg-white dark:bg-[#19191b] hover:bg-[#f4f4f5] dark:hover:bg-[#232325] disabled:opacity-50 text-xs font-medium text-[#525252] dark:text-[#a1a1a6] transition-colors cursor-pointer ${focusRing}`}
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isSavingDesc || editingExpiryError !== null}
                          className={`h-8 px-3 rounded-md bg-[#171717] hover:bg-[#171717]/90 dark:bg-[#ededed] dark:hover:bg-[#ededed]/90 disabled:opacity-50 text-xs font-medium text-white dark:text-[#141415] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${focusRing}`}
                        >
                          {isSavingDesc ? (
                            <>
                              <Spinner size={16} />
                              <span>Saving...</span>
                            </>
                          ) : (
                            "Save"
                          )}
                        </button>
                      </div>
                    </div>
                  </form>
                ) : (
                  a.description && (
                    <div className="mt-2 pl-3.5 text-sm text-[#525252] dark:text-[#a1a1a6] break-words leading-relaxed">
                      {a.description}
                    </div>
                  )
                )}

                {/* Per-Alias Stats */}
                <div className="mt-2 pl-3.5 font-mono text-xs tabular-nums text-[#737373] dark:text-[#85858b] flex flex-wrap items-center gap-x-1.5 gap-y-1">
                  <span>
                    {a.emails_forwarded ?? 0} forwarded · {a.spam_blocked ?? 0}{" "}
                    blocked
                  </span>
                  {a.expires_at && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span title={`UTC: ${a.expires_at}`}>
                        Expires {formatExpirationForDisplay(a.expires_at)}
                      </span>
                    </>
                  )}
                </div>

                {/* Bottom Action Bar */}
                <div className="mt-3 pt-3 border-t border-[#171717]/[0.07] dark:border-[#ededed]/[0.07] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={a.is_active}
                      aria-label={`Toggle ${a.alias}`}
                      disabled={isToggling || isDeleting}
                      onClick={() => handleToggle(a.id, a.is_active)}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${focusRing} ${
                        a.is_active
                          ? "bg-[#16a34a] dark:bg-[#4cc38a]"
                          : "bg-[#171717]/20 dark:bg-[#ededed]/20"
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ease-[cubic-bezier(0.22,1,0.36,1)] ${
                          a.is_active ? "translate-x-4.5" : "translate-x-0.5"
                        }`}
                      />
                    </button>
                    {isToggling ? (
                      <span className="inline-flex items-center gap-2 text-xs text-[#737373] dark:text-[#85858b]">
                        <Spinner size={16} />
                        <span>Updating...</span>
                      </span>
                    ) : (
                      <span
                        className={`text-xs font-medium ${
                          a.is_active
                            ? "text-[#16a34a] dark:text-[#4cc38a]"
                            : "text-[#737373] dark:text-[#85858b]"
                        }`}
                      >
                        {a.is_active ? "Active" : "Paused"}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isDeleting ? (
                      <>
                        <button
                          type="button"
                          disabled
                          className="h-7 px-2.5 rounded-md border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] text-xs font-medium text-[#737373] dark:text-[#85858b] opacity-50 cursor-not-allowed"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled
                          className="h-7 px-2.5 rounded-md border border-[#dc2626]/30 dark:border-[#e5484d]/30 bg-[#dc2626]/10 dark:bg-[#e5484d]/15 text-[#dc2626] dark:text-[#e5484d] text-xs font-medium inline-flex items-center gap-2 opacity-75 cursor-not-allowed"
                        >
                          <Spinner size={16} />
                          <span>Deleting...</span>
                        </button>
                      </>
                    ) : isConfirmingDelete ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className={`h-7 px-2.5 rounded-md border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] bg-white dark:bg-[#19191b] hover:bg-[#f4f4f5] dark:hover:bg-[#232325] text-xs font-medium text-[#525252] dark:text-[#a1a1a6] transition-colors cursor-pointer ${focusRing}`}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(a.id)}
                          aria-label={`Confirm delete ${a.alias}`}
                          className={`h-7 px-2.5 rounded-md border border-[#dc2626]/30 dark:border-[#e5484d]/30 bg-[#dc2626]/10 dark:bg-[#e5484d]/15 hover:bg-[#dc2626]/20 dark:hover:bg-[#e5484d]/25 text-[#dc2626] dark:text-[#e5484d] text-xs font-medium transition-colors cursor-pointer ${focusRing}`}
                        >
                          Confirm
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => startEditing(a)}
                          disabled={editingAliasId === a.id || isSavingDesc}
                          className={`h-7 px-2.5 rounded-md text-xs font-medium text-[#737373] dark:text-[#85858b] hover:text-[#171717] dark:hover:text-[#ededed] hover:bg-[#f4f4f5] dark:hover:bg-[#232325] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer ${focusRing}`}
                          title="Edit description"
                          aria-label={`Edit description for ${a.alias}`}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(a.id)}
                          className={`h-7 px-2.5 rounded-md text-xs font-medium text-[#737373] dark:text-[#85858b] hover:text-[#dc2626] dark:hover:text-[#e5484d] hover:bg-[#dc2626]/10 dark:hover:bg-[#e5484d]/15 transition-colors cursor-pointer ${focusRing}`}
                          title="Delete alias"
                          aria-label={`Delete ${a.alias}`}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
};
