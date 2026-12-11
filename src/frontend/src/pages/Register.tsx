import { startRegistration } from "@simplewebauthn/browser";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../lib/AuthContext";
import { isValidEmail, isValidUsername } from "../lib/validation";

export const Register = () => {
  const { loadMyDetails: refresh } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("testuser");
  const [email, setEmail] = useState("test@example.com");
  const [status, setStatus] = useState<{
    msg: string;
    isError: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const usernameValid = isValidUsername(username);
  const emailValid = isValidEmail(email);
  const showUsernameError = username.length > 0 && !usernameValid;
  const showEmailError = email.length > 0 && !emailValid;

  const setFeedback = (msg: string, isError = false) => {
    setStatus({ msg, isError });
  };

  const handleRegister = async () => {
    setLoading(true);
    try {
      setFeedback("Fetching options...");

      // 1. Get options from server
      const respOptions = await fetch("/auth/register/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, email }),
      });

      if (!respOptions.ok) {
        const text = await respOptions.text();
        console.error("Options error response:", text);
        try {
          const error = JSON.parse(text);
          throw new Error(error.error || "Failed to fetch options");
        } catch {
          throw new Error(
            `Server returned error (${respOptions.status}): ${text.slice(0, 100)}`,
          );
        }
      }

      const options = await respOptions.json();
      setFeedback("Options received. Signature requested...");

      // 2. Start WebAuthn Registration
      const attestationResponse = await startRegistration({
        optionsJSON: options,
      });
      setFeedback("Signature generated. Verifying...");

      // 3. Send response back to server
      const respVerify = await fetch("/auth/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, response: attestationResponse }),
      });

      if (!respVerify.ok) {
        const error = await respVerify.json();
        throw new Error(error.error || "Verification failed");
      }

      setFeedback("Registration successful! Your account is ready.");
      await refresh();
      navigate("/");
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "An unknown error occurred";
      console.error(err);
      setFeedback(`Error: ${message}`, true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-md mx-auto py-8">
      <div className="w-full p-6 sm:p-8 rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-zinc-900/60 space-y-5 text-left">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Create your account
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Your real email stays hidden behind your aliases.
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <label
              htmlFor="username"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5"
            >
              Username
            </label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              disabled={loading}
              className={`w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border outline-none text-sm text-zinc-900 dark:text-zinc-100 disabled:opacity-50 transition-colors ${
                showUsernameError
                  ? "border-red-500"
                  : "border-zinc-300 dark:border-white/10 focus:border-zinc-500 dark:focus:border-zinc-400"
              }`}
            />
            {showUsernameError && (
              <p className="mt-1.5 text-xs text-red-600 dark:text-rose-400">
                Use 1–50 lowercase letters, numbers, and hyphens only (no
                leading or trailing hyphens).
              </p>
            )}
          </div>
          <div>
            <label
              htmlFor="email"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5"
            >
              Email Address
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={loading}
              className={`w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border outline-none text-sm text-zinc-900 dark:text-zinc-100 disabled:opacity-50 transition-colors ${
                showEmailError
                  ? "border-red-500"
                  : "border-zinc-300 dark:border-white/10 focus:border-zinc-500 dark:focus:border-zinc-400"
              }`}
            />
            {showEmailError && (
              <p className="mt-1.5 text-xs text-red-600 dark:text-rose-400">
                Please enter a valid email address.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleRegister}
            disabled={!usernameValid || !emailValid || loading}
            className="w-full py-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-zinc-50 dark:text-zinc-950 text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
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
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="7.5" cy="15.5" r="5.5" />
                <path d="m21 2-9.6 9.6" />
                <path d="m15.5 7.5 3 3L22 7l-3-3" />
              </svg>
            )}
            <span>{loading ? "Processing..." : "Register with Passkey"}</span>
          </button>
        </div>

        {status && (
          <div
            className={`p-3 rounded-lg border text-xs break-words ${
              status.isError
                ? "border-red-500/20 bg-red-500/10 text-red-700 dark:text-rose-300"
                : "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            }`}
          >
            {status.msg}
          </div>
        )}

        <p className="text-xs text-zinc-500 text-center pt-1">
          Already registered?{" "}
          <Link
            to="/login"
            className="text-zinc-900 dark:text-zinc-200 hover:underline font-medium"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
};
