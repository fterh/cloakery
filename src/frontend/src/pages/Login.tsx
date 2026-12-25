import { startAuthentication } from "@simplewebauthn/browser";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../lib/AuthContext";

const parseErrorMessage = async (
  resp: Response,
  fallback: string,
): Promise<string> => {
  const text = await resp.text();
  if (!text) return fallback;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return `Server returned error (${resp.status}): ${text.slice(0, 100)}`;
  }

  if (
    typeof parsed === "object" &&
    parsed !== null &&
    typeof (parsed as { error?: unknown }).error === "string" &&
    (parsed as { error: string }).error.length > 0
  ) {
    return (parsed as { error: string }).error;
  }

  return fallback;
};

const isPasskeyCanceledError = (err: unknown): boolean => {
  if (!(err instanceof Error)) return false;
  return (
    err.name === "NotAllowedError" ||
    (err as { code?: string }).code === "ERROR_CEREMONY_ABORTED"
  );
};

export const Login = () => {
  const { loadMyDetails: refresh } = useAuth();
  const navigate = useNavigate();
  const [status, setStatus] = useState<{
    msg: string;
    isError: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const setFeedback = (msg: string, isError = false) => {
    setStatus({ msg, isError });
  };

  const handleLogin = async () => {
    if (loading) return;

    setLoading(true);
    try {
      setFeedback("Preparing passkey...");

      // 1. Get discoverable authentication options from server
      const respOptions = await fetch("/auth/login/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });

      if (!respOptions.ok) {
        throw new Error(
          await parseErrorMessage(respOptions, "Failed to fetch options"),
        );
      }

      const { challengeId, ...authOptions } = await respOptions.json();
      if (typeof challengeId !== "string" || !challengeId) {
        throw new Error("Invalid login options from server");
      }

      setFeedback("Confirm with your passkey...");

      // 2. Start WebAuthn discoverable authentication
      const assertionResponse = await startAuthentication({
        optionsJSON: authOptions,
      });
      setFeedback("Signing in...");

      // 3. Send response back to server
      const respVerify = await fetch("/auth/login/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId, response: assertionResponse }),
      });

      if (!respVerify.ok) {
        throw new Error(
          await parseErrorMessage(respVerify, "Verification failed"),
        );
      }

      setFeedback("Signed in, redirecting...");
      await refresh();
      navigate("/");
    } catch (err: unknown) {
      console.error(err);
      if (isPasskeyCanceledError(err)) {
        setFeedback(
          "Passkey sign-in was canceled. Try again when ready.",
          true,
        );
      } else {
        const message =
          err instanceof Error ? err.message : "An unknown error occurred";
        setFeedback(message, true);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-sm mx-auto py-8">
      <div className="w-full p-6 rounded-2xl border border-[#141a16]/[0.11] dark:border-[#eaefe9]/[0.11] bg-[#fafbf9] dark:bg-[#171c19] shadow-[0_1px_2px_rgba(20,26,22,0.04)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] space-y-5 text-left">
        <div className="space-y-1">
          <h2 className="text-xl font-medium tracking-tight text-[#141a16] dark:text-[#eaefe9]">
            Sign in
          </h2>
          <p className="text-xs text-[#556058] dark:text-[#8b968e]">
            Choose a passkey to continue
          </p>
        </div>

        <button
          type="button"
          onClick={handleLogin}
          disabled={loading}
          className="w-full h-10 rounded-lg bg-[#141a16] hover:bg-[#141a16]/90 dark:bg-[#eaefe9] dark:hover:bg-[#eaefe9]/90 text-[#fafbf9] dark:text-[#111513] text-sm font-medium inline-flex items-center justify-center gap-2 transition-[background-color,transform,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157347]/40 dark:focus-visible:ring-[#4cc38a]/40 cursor-pointer"
        >
          {loading ? (
            <Spinner size={16} />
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
              <circle cx="7.5" cy="15.5" r="5.5" />
              <path d="m21 2-9.6 9.6" />
              <path d="m15.5 7.5 3 3L22 7l-3-3" />
            </svg>
          )}
          <span>{loading ? "Processing..." : "Sign in with passkey"}</span>
        </button>

        {status && (
          <div
            className={`p-3 rounded-lg border text-xs break-words ${
              status.isError
                ? "border-[#c92a2a]/25 dark:border-[#e55353]/25 bg-[#c92a2a]/10 dark:bg-[#e55353]/12 text-[#c92a2a] dark:text-[#e55353]"
                : "border-[#157347]/25 dark:border-[#4cc38a]/25 bg-[#157347]/10 dark:bg-[#4cc38a]/12 text-[#157347] dark:text-[#4cc38a]"
            }`}
          >
            {status.msg}
          </div>
        )}

        <p className="text-xs text-[#556058] dark:text-[#8b968e] text-center pt-1">
          No account yet?{" "}
          <Link
            to="/register"
            className="text-[#141a16] dark:text-[#eaefe9] hover:underline font-medium rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157347]/40 dark:focus-visible:ring-[#4cc38a]/40"
          >
            Create account
          </Link>
        </p>
      </div>
    </div>
  );
};
