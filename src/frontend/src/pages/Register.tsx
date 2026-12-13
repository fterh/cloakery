import { startRegistration } from "@simplewebauthn/browser";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../lib/AuthContext";
import { isValidEmail, isValidUsername } from "../lib/validation";

export const Register = () => {
  const { loadMyDetails: refresh } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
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

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usernameValid || !emailValid || loading) return;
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
      <div className="w-full p-6 rounded-2xl border border-[#141a16]/[0.11] dark:border-[#eaefe9]/[0.11] bg-[#fafbf9] dark:bg-[#171c19] shadow-[0_1px_2px_rgba(20,26,22,0.04)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] space-y-5 text-left">
        <div className="space-y-1">
          <h2 className="text-xl font-medium tracking-tight text-[#141a16] dark:text-[#eaefe9]">
            Create account
          </h2>
          <p className="text-xs text-[#556058] dark:text-[#8b968e]">
            Your real email stays hidden behind your aliases
          </p>
        </div>

        <form onSubmit={handleRegister} className="space-y-4">
          <div className="space-y-2">
            <label
              htmlFor="username"
              className="block text-xs font-medium text-[#39443d] dark:text-[#b9c4bc]"
            >
              Username
            </label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              disabled={loading}
              placeholder="alex"
              aria-invalid={showUsernameError}
              className={`w-full h-10 px-3 rounded-lg bg-[#e7ebe6] dark:bg-[#202723] border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157347]/40 dark:focus-visible:ring-[#4cc38a]/40 text-sm text-[#141a16] dark:text-[#eaefe9] placeholder:text-[#556058] dark:placeholder:text-[#8b968e] disabled:opacity-50 transition-colors ${
                showUsernameError
                  ? "border-red-500"
                  : "border-[#141a16]/[0.11] dark:border-[#eaefe9]/[0.11]"
              }`}
            />
            <p className="text-xs text-[#556058] dark:text-[#8b968e]">
              Aliases look like{" "}
              <span
                className={`font-mono break-all ${
                  username
                    ? "text-[#141a16] dark:text-[#eaefe9]"
                    : "text-[#556058] dark:text-[#8b968e]"
                }`}
              >
                {`your-alias@${username || "username"}.cloakery.io`}
              </span>
            </p>
            {showUsernameError && (
              <p className="mt-1.5 text-xs text-[#c92a2a] dark:text-[#e55353]">
                Use 1–50 lowercase letters, numbers, and hyphens only (no
                leading or trailing hyphens).
              </p>
            )}
          </div>
          <div className="space-y-2">
            <label
              htmlFor="email"
              className="block text-xs font-medium text-[#39443d] dark:text-[#b9c4bc]"
            >
              Email address
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={loading}
              placeholder="you@example.com"
              aria-invalid={showEmailError}
              className={`w-full h-10 px-3 rounded-lg bg-[#e7ebe6] dark:bg-[#202723] border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157347]/40 dark:focus-visible:ring-[#4cc38a]/40 text-sm text-[#141a16] dark:text-[#eaefe9] placeholder:text-[#556058] dark:placeholder:text-[#8b968e] disabled:opacity-50 transition-colors ${
                showEmailError
                  ? "border-red-500"
                  : "border-[#141a16]/[0.11] dark:border-[#eaefe9]/[0.11]"
              }`}
            />
            {showEmailError && (
              <p className="mt-1.5 text-xs text-[#c92a2a] dark:text-[#e55353]">
                Please enter a valid email address.
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={!usernameValid || !emailValid || loading}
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
            <span>
              {loading ? "Processing..." : "Create account with passkey"}
            </span>
          </button>
        </form>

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
          Already have an account?{" "}
          <Link
            to="/login"
            className="text-[#141a16] dark:text-[#eaefe9] hover:underline font-medium rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157347]/40 dark:focus-visible:ring-[#4cc38a]/40"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
};
