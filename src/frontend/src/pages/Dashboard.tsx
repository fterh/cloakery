import { useCallback, useEffect, useRef, useState } from "react";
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

type Alias = CachedAlias;

export const Dashboard = () => {
  const { user } = useAuth();
  const emailDomain = user?.emailDomain || "cloakery.io";
  const [initialCachedAliases] = useState<Alias[] | null>(() =>
    getCachedAliases(),
  );
  const [aliases, setAliases] = useState<Alias[]>(
    () => initialCachedAliases ?? [],
  );
  const [loading, setLoading] = useState(() => initialCachedAliases === null);
  const [newAliasName, setNewAliasName] = useState("");
  const [newAliasDesc, setNewAliasDesc] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [togglingIds, setTogglingIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingIds, setDeletingIds] = useState<Record<string, boolean>>({});
  const [editingAliasId, setEditingAliasId] = useState<string | null>(null);
  const [editingDesc, setEditingDesc] = useState("");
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
        const slug = generateUniqueAlias((data ?? []).map((a) => a.alias));
        if (slug) {
          setNewAliasName(slug);
        }
      }
    })();
  }, [fetchAliases]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreating) return;
    setError(null);
    setIsCreating(true);
    try {
      const resp = await fetch("/aliases", {
        method: "POST",
        body: JSON.stringify({
          alias: newAliasName,
          description: newAliasDesc,
        }),
      });
      if (resp.ok) {
        setNewAliasDesc("");
        const updated = await fetchAliases();
        const existingNames = updated
          ? updated.map((a) => a.alias)
          : [...aliases.map((a) => a.alias), newAliasName];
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
    const slug = generateUniqueAlias(aliases.map((a) => a.alias));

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
    setEditError(null);
  };

  const cancelEditing = () => {
    setEditingAliasId(null);
    setEditingDesc("");
    setEditError(null);
  };

  const handleSaveDescription = async (id: string) => {
    if (isSavingDesc) return;
    setIsSavingDesc(true);
    setEditError(null);
    try {
      const resp = await fetch(`/aliases/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ description: editingDesc }),
      });
      if (resp.ok) {
        await fetchAliases();
        setEditingAliasId(null);
        setEditingDesc("");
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

  const activeCount = aliases.filter((a) => a.is_active).length;
  const forwardedCount = aliases.reduce(
    (sum, a) => sum + (a.emails_forwarded ?? 0),
    0,
  );
  const blockedCount = aliases.reduce(
    (sum, a) => sum + (a.spam_blocked ?? 0),
    0,
  );
  const isConflict = hasAliasConflict(
    newAliasName,
    aliases.map((a) => a.alias),
  );
  const addressSuffix = `@${user?.username}.${emailDomain}`;

  return (
    <div className="w-full text-left py-6 sm:py-10 space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          Dashboard
        </h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Welcome back, {user?.username}. Manage your cloaked email addresses.
        </p>
      </div>

      {/* Compact 3-Column Metrics Strip */}
      <section
        aria-label="Statistics"
        className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-zinc-900/60 grid grid-cols-3 divide-x divide-zinc-200 dark:divide-white/[0.06]"
      >
        <div className="px-3 py-3 sm:px-5 sm:py-4">
          <div className="text-lg sm:text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
            {activeCount}
          </div>
          <div className="text-xs leading-tight text-zinc-500 dark:text-zinc-400 mt-0.5">
            Active Aliases
          </div>
        </div>
        <div className="px-3 py-3 sm:px-5 sm:py-4">
          <div className="text-lg sm:text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
            {forwardedCount}
          </div>
          <div className="text-xs leading-tight text-zinc-500 dark:text-zinc-400 mt-0.5">
            Emails Forwarded
          </div>
        </div>
        <div className="px-3 py-3 sm:px-5 sm:py-4">
          <div className="text-lg sm:text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
            {blockedCount}
          </div>
          <div className="text-xs leading-tight text-zinc-500 dark:text-zinc-400 mt-0.5">
            Spam Blocked
          </div>
        </div>
      </section>

      {/* Create Alias Composer */}
      <section className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-zinc-900/60 p-4 sm:p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            New alias
          </h2>
          <span className="font-mono text-xs text-zinc-400 dark:text-zinc-500 truncate max-w-[210px] sm:max-w-xs">
            {newAliasName || "alias"}
            {addressSuffix}
          </span>
        </div>

        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Alias name"
                className={`flex-1 min-w-0 px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border font-mono text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 outline-none disabled:opacity-50 transition-colors ${
                  isConflict
                    ? "border-red-500"
                    : "border-zinc-300 dark:border-white/10 focus:border-zinc-500 dark:focus:border-zinc-400"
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
                className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/[0.04] hover:bg-zinc-200/70 dark:hover:bg-white/[0.09] disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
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
              <p className="mt-1.5 text-xs text-red-600 dark:text-rose-400">
                This alias is already taken.
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-2">
            <input
              type="text"
              placeholder="Description (optional)"
              className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-white/10 focus:border-zinc-500 dark:focus:border-zinc-400 outline-none text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 disabled:opacity-50 transition-colors"
              value={newAliasDesc}
              onChange={(e) => setNewAliasDesc(e.target.value)}
              disabled={isCreating}
            />
            <button
              type="submit"
              disabled={isConflict || isCreating}
              className={`w-full sm:w-auto sm:px-5 py-2 rounded-lg text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors shrink-0 ${
                isConflict || isCreating
                  ? "bg-zinc-200 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500 cursor-not-allowed"
                  : "bg-zinc-900 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white cursor-pointer"
              }`}
            >
              {isCreating ? (
                <>
                  <Spinner size={14} />
                  <span>Creating...</span>
                </>
              ) : (
                "Create"
              )}
            </button>
          </div>
          {error && (
            <div className="text-red-600 dark:text-rose-400 text-xs">
              {error}
            </div>
          )}
        </form>
      </section>

      {/* Alias List */}
      <section className="space-y-3">
        {loading ? (
          <div className="flex items-center justify-center gap-2 text-zinc-500 dark:text-zinc-400 py-8 text-sm">
            <Spinner size={16} />
            <span>Loading...</span>
          </div>
        ) : aliases.length === 0 ? (
          <div className="rounded-xl border border-zinc-200 dark:border-white/[0.06] bg-white/70 dark:bg-zinc-900/40 text-zinc-500 dark:text-zinc-400 text-center italic py-10 text-sm">
            No aliases yet.
          </div>
        ) : (
          aliases.map((a) => {
            const fullEmail = `${a.alias}${addressSuffix}`;
            const isCopied = copiedAliasId === a.id;
            const isToggling = Boolean(togglingIds[a.id]);
            const isConfirmingDelete = confirmDeleteId === a.id;
            const isDeleting = Boolean(deletingIds[a.id]);

            return (
              <article
                key={a.id}
                className={`rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-zinc-900/60 p-4 transition-colors ${
                  a.is_active ? "" : "opacity-75"
                }`}
              >
                {/* Top Row: Stacked Alias + Domain and Copy Button */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div
                      className={`font-mono text-sm sm:text-[15px] font-medium leading-snug break-all ${
                        a.is_active
                          ? "text-zinc-900 dark:text-zinc-50"
                          : "text-zinc-500 dark:text-zinc-400"
                      }`}
                    >
                      {a.alias}
                    </div>
                    <div className="font-mono text-xs text-zinc-500 leading-snug break-all mt-0.5">
                      {addressSuffix}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy(a.id, fullEmail)}
                    aria-label={`Copy ${fullEmail}`}
                    title="Copy email address"
                    className={`shrink-0 flex items-center gap-1.5 rounded-lg border transition-colors cursor-pointer ${
                      isCopied
                        ? "px-2.5 py-1.5 bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                        : "p-2 border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-zinc-500 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white"
                    }`}
                  >
                    {isCopied ? (
                      <>
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          width="15"
                          height="15"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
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
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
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
                    className="mt-2 text-xs text-red-600 dark:text-rose-400"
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
                    className="mt-3 w-full"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-2">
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
                        className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-white/15 focus:border-zinc-500 dark:focus:border-zinc-400 outline-none text-sm text-zinc-900 dark:text-zinc-100 disabled:opacity-50"
                      />
                      <div className="flex items-center justify-end gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={cancelEditing}
                          disabled={isSavingDesc}
                          className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-white/10 bg-white dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.08] disabled:opacity-50 text-xs font-medium text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isSavingDesc}
                          className="px-3.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white disabled:opacity-50 text-xs font-medium text-zinc-50 dark:text-zinc-950 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          {isSavingDesc ? (
                            <>
                              <Spinner size={12} />
                              <span>Saving...</span>
                            </>
                          ) : (
                            "Save"
                          )}
                        </button>
                      </div>
                    </div>
                    {editError && (
                      <div className="text-red-600 dark:text-rose-400 text-xs mt-1.5">
                        {editError}
                      </div>
                    )}
                  </form>
                ) : (
                  a.description && (
                    <div className="mt-2 text-sm text-zinc-600 dark:text-zinc-400 break-words leading-relaxed">
                      {a.description}
                    </div>
                  )
                )}

                {/* Bottom Action Bar */}
                <div className="mt-3.5 pt-3 border-t border-zinc-100 dark:border-white/[0.06] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={a.is_active}
                      aria-label={`Toggle ${a.alias}`}
                      disabled={isToggling || isDeleting}
                      onClick={() => handleToggle(a.id, a.is_active)}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors cursor-pointer focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed ${
                        a.is_active
                          ? "bg-emerald-600 dark:bg-emerald-500"
                          : "bg-zinc-300 dark:bg-zinc-700"
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                          a.is_active
                            ? "translate-x-[18px]"
                            : "translate-x-[3px]"
                        }`}
                      />
                    </button>
                    {isToggling ? (
                      <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                        <Spinner size={12} />
                        <span>Updating...</span>
                      </span>
                    ) : (
                      <span
                        className={`text-xs font-medium ${
                          a.is_active
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-zinc-500"
                        }`}
                      >
                        {a.is_active ? "Active" : "Paused"}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isDeleting ? (
                      <>
                        <button
                          type="button"
                          disabled
                          className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-white/10 text-xs font-medium text-zinc-400 dark:text-zinc-500 opacity-50 cursor-not-allowed"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled
                          className="px-2.5 py-1 rounded-md border border-red-500/30 bg-red-500/10 text-red-600 dark:text-rose-400 text-xs font-medium inline-flex items-center gap-1.5 opacity-75 cursor-not-allowed"
                        >
                          <Spinner size={12} />
                          <span>Deleting...</span>
                        </button>
                      </>
                    ) : isConfirmingDelete ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-white/10 bg-white dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-xs font-medium text-zinc-600 dark:text-zinc-300 transition-colors cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(a.id)}
                          aria-label={`Confirm delete ${a.alias}`}
                          className="px-2.5 py-1 rounded-md border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-rose-400 text-xs font-medium transition-colors cursor-pointer"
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
                          className="px-2.5 py-1 rounded-md text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                          title="Edit description"
                          aria-label={`Edit description for ${a.alias}`}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(a.id)}
                          className="px-2.5 py-1 rounded-md text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-rose-400 hover:bg-red-500/10 transition-colors cursor-pointer"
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
