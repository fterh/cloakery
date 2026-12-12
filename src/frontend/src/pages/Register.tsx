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

      setFeedback("Account created, redirecting...");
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
    <div className="w-full max-w-sm mx-auto py-8">
      <div className="w-full p-6 rounded-2xl border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] bg-white dark:bg-[#19191b] shadow-[0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] space-y-5 text-left">
        <div className="space-y-1">
          <h2 className="text-xl font-medium tracking-tight text-[#171717] dark:text-[#ededed]">
            Create account
          </h2>
          <p className="text-xs text-[#737373] dark:text-[#85858b]">
            Your real email stays hidden behind your aliases
          </p>
        </div>

        <div className="space-y-4">
          <div className="space-y-2">
            <label
              htmlFor="username"
              className="block text-xs font-medium text-[#525252] dark:text-[#a1a1a6]"
            >
              Username
            </label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              disabled={loading}
              className={`w-full h-10 px-3 rounded-lg bg-[#f4f4f5] dark:bg-[#232325] border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803d]/40 dark:focus-visible:ring-[#4cc38a]/40 text-sm text-[#171717] dark:text-[#ededed] disabled:opacity-50 transition-colors ${
                showUsernameError
                  ? "border-red-500"
                  : "border-zinc-300 dark:border-[#ededed]/[0.08]"
              }`}
            />
            {showUsernameError && (
              <p className="mt-1.5 text-xs text-[#dc2626] dark:text-[#e5484d]">
                Use 1–50 lowercase letters, numbers, and hyphens only (no
                leading or trailing hyphens).
              </p>
            )}
          </div>
          <div className="space-y-2">
            <label
              htmlFor="email"
              className="block text-xs font-medium text-[#525252] dark:text-[#a1a1a6]"
            >
              Email Address
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={loading}
              className={`w-full h-10 px-3 rounded-lg bg-[#f4f4f5] dark:bg-[#232325] border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803d]/40 dark:focus-visible:ring-[#4cc38a]/40 text-sm text-[#171717] dark:text-[#ededed] disabled:opacity-50 transition-colors ${
                showEmailError
                  ? "border-red-500"
                  : "border-zinc-300 dark:border-[#ededed]/[0.08]"
              }`}
            />
            {showEmailError && (
              <p className="mt-1.5 text-xs text-[#dc2626] dark:text-[#e5484d]">
                Please enter a valid email address.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleRegister}
            disabled={!usernameValid || !emailValid || loading}
            className="w-full h-10 rounded-lg bg-[#171717] hover:bg-[#171717]/90 dark:bg-[#ededed] dark:hover:bg-[#ededed]/90 text-white dark:text-[#141415] text-sm font-medium inline-flex items-center justify-center gap-2 transition-[background-color,transform,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803d]/40 dark:focus-visible:ring-[#4cc38a]/40 cursor-pointer"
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
            <span>{loading ? "Processing..." : "Register with Passkey"}</span>
          </button>
        </div>

        {status && (
          <div
            className={`p-3 rounded-lg border text-xs break-words ${
              status.isError
                ? "border-[#dc2626]/20 dark:border-[#e5484d]/20 bg-[#dc2626]/10 dark:bg-[#e5484d]/10 text-[#dc2626] dark:text-[#e5484d]"
                : "border-[#16a34a]/20 dark:border-[#4cc38a]/20 bg-[#16a34a]/10 dark:bg-[#4cc38a]/10 text-[#16a34a] dark:text-[#4cc38a]"
            }`}
          >
            {status.msg}
          </div>
        )}

        <p className="text-xs text-[#737373] dark:text-[#85858b] text-center pt-1">
          Already registered?{" "}
          <Link
            to="/login"
            className="text-[#171717] dark:text-[#ededed] hover:underline font-medium rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803d]/40 dark:focus-visible:ring-[#4cc38a]/40"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
};
