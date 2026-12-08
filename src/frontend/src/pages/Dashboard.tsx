import { useCallback, useEffect, useRef, useState } from "react";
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
  const [error, setError] = useState<string | null>(null);
  const [editingAliasId, setEditingAliasId] = useState<string | null>(null);
  const [editingDesc, setEditingDesc] = useState("");
  const [isSavingDesc, setIsSavingDesc] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const hasInitializedAliasRef = useRef(false);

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
    setError(null);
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

  const handleToggle = async (id: string, currentStatus: boolean) => {
    try {
      const resp = await fetch(`/aliases/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !currentStatus }),
      });
      if (resp.ok) fetchAliases();
    } catch (err) {
      console.error("Failed to toggle", err);
    }
  };

  const startEditing = (alias: Alias) => {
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
    if (!confirm("Are you sure?")) return;
    try {
      const resp = await fetch(`/aliases/${id}`, { method: "DELETE" });
      if (resp.ok) fetchAliases();
    } catch (err) {
      console.error("Failed to delete", err);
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

  return (
    <div className="w-full max-w-4xl mx-auto text-left py-12">
      <h1 className="text-4xl font-bold text-white mb-2">Dashboard</h1>
      <p className="text-slate-400 mb-8">
        Welcome back, {user?.username}. Manage your cloaked email addresses
        here.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-12">
        <div className="p-6 bg-slate-800/50 border border-slate-700 rounded-2xl backdrop-blur-sm">
          <div className="text-2xl font-bold text-white mb-1">
            {activeCount}
          </div>
          <div className="text-sm text-slate-400">Active Aliases</div>
        </div>
        <div className="p-6 bg-slate-800/50 border border-slate-700 rounded-2xl backdrop-blur-sm">
          <div className="text-2xl font-bold text-white mb-1">
            {forwardedCount}
          </div>
          <div className="text-sm text-slate-400">Emails Forwarded</div>
        </div>
        <div className="p-6 bg-slate-800/50 border border-slate-700 rounded-2xl backdrop-blur-sm">
          <div className="text-2xl font-bold text-white mb-1">
            {blockedCount}
          </div>
          <div className="text-sm text-slate-400">Spam Blocked</div>
        </div>
      </div>

      {/* Rudimentary Create Form */}
      <div className="p-6 bg-slate-800/50 border border-slate-700 rounded-2xl mb-8">
        <h2 className="text-xl font-bold text-white mb-4">Create Alias</h2>
        <form onSubmit={handleCreate} className="flex flex-col gap-4">
          <div className="flex gap-2">
            <div className="flex-1 relative">
              <input
                type="text"
                placeholder="Alias name"
                className={`w-full p-2 rounded bg-slate-900 border text-white transition-colors ${
                  isConflict ? "border-red-500" : "border-slate-700"
                }`}
                value={newAliasName}
                onChange={(e) => {
                  hasInitializedAliasRef.current = true;
                  setNewAliasName(normalizeAliasInput(e.target.value));
                }}
                required
              />
              {isConflict && (
                <div className="absolute left-0 -bottom-5 text-red-500 text-xs">
                  This alias is already taken.
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={handleGenerate}
              className="px-4 py-2 bg-slate-700 hover:bg-slate-600 rounded font-bold text-white transition-colors h-[42px]"
            >
              Regenerate
            </button>
          </div>
          <div className={isConflict ? "mt-2" : ""}>
            <input
              type="text"
              placeholder="Description (optional)"
              className="w-full p-2 rounded bg-slate-900 border border-slate-700 text-white"
              value={newAliasDesc}
              onChange={(e) => setNewAliasDesc(e.target.value)}
            />
          </div>
          <button
            type="submit"
            disabled={isConflict}
            className={`px-4 py-2 rounded font-bold text-white transition-colors ${
              isConflict
                ? "bg-slate-700 cursor-not-allowed opacity-50"
                : "bg-blue-600 hover:bg-blue-500"
            }`}
          >
            Create
          </button>
          {error && <div className="text-red-500 text-sm">{error}</div>}
        </form>
      </div>

      {/* Rudimentary Alias List */}
      <div className="space-y-4">
        {loading ? (
          <div className="text-white text-center">Loading...</div>
        ) : aliases.length === 0 ? (
          <div className="text-slate-400 text-center italic py-8">
            No aliases yet.
          </div>
        ) : (
          aliases.map((a) => (
            <div
              key={a.id}
              className="p-4 bg-slate-800/50 border border-slate-700 rounded-xl flex justify-between items-center gap-4"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-1 mb-1">
                  <span className="text-white font-mono font-bold text-lg">
                    {a.alias}
                  </span>
                  <span className="text-slate-500 font-medium">
                    @{user?.username}.{emailDomain}
                  </span>
                </div>
                {editingAliasId === a.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveDescription(a.id);
                    }}
                    className="mt-1"
                  >
                    <div className="flex items-center gap-2">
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
                        className="w-full p-1.5 rounded bg-slate-900 border border-slate-700 text-white text-sm"
                      />
                      <button
                        type="submit"
                        disabled={isSavingDesc}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded text-xs font-bold text-white transition-colors shrink-0"
                      >
                        {isSavingDesc ? "Saving..." : "Save"}
                      </button>
                      <button
                        type="button"
                        onClick={cancelEditing}
                        disabled={isSavingDesc}
                        className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 rounded text-xs font-bold text-white transition-colors shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                    {editError && (
                      <div className="text-red-500 text-xs mt-1">
                        {editError}
                      </div>
                    )}
                  </form>
                ) : (
                  <div className="text-slate-400 text-sm">{a.description}</div>
                )}
              </div>
              <div className="flex items-center gap-4 shrink-0">
                <button
                  type="button"
                  onClick={() => handleToggle(a.id, a.is_active)}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
                    a.is_active ? "bg-blue-600" : "bg-slate-700"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      a.is_active ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => startEditing(a)}
                  disabled={editingAliasId === a.id || isSavingDesc}
                  className="p-2 text-slate-500 hover:text-blue-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  title="Edit description"
                  aria-label={`Edit description for ${a.alias}`}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <title>Edit description</title>
                    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                    <path d="m15 5 4 4" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(a.id)}
                  className="p-2 text-slate-500 hover:text-red-500 transition-colors"
                  title="Delete alias"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <title>Delete</title>
                    <path d="M3 6h18" />
                    <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                    <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                  </svg>
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
