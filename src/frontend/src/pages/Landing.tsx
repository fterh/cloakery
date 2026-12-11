import { Link } from "react-router-dom";
import { useAuth } from "../lib/AuthContext";
import { Dashboard } from "./Dashboard";

export const Landing = () => {
  const { user, isLoading } = useAuth();

  if (isLoading) return null;

  if (user) {
    return <Dashboard />;
  }

  return (
    <div className="w-full max-w-2xl mx-auto py-12 sm:py-20 flex flex-col items-center text-center">
      <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-zinc-200 dark:border-white/10 bg-white/80 dark:bg-white/[0.03] text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-7">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
        Privacy-first email relay
      </div>

      <h1 className="text-4xl sm:text-6xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 leading-[1.1] mb-5">
        Your inbox,{" "}
        <span className="text-zinc-400 dark:text-zinc-400">cloaked.</span>
      </h1>

      <p className="text-base sm:text-lg text-zinc-500 dark:text-zinc-400 max-w-lg mx-auto leading-relaxed mb-8">
        Protect your email address from spam, marketing, and data breaches.
        Generate clean aliases in seconds and forward mail privately.
      </p>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 w-full sm:w-auto">
        <Link
          to="/register"
          className="px-6 py-2.5 rounded-lg bg-zinc-900 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-sm font-medium transition-colors text-center"
        >
          Get started
        </Link>
        <Link
          to="/login"
          className="px-6 py-2.5 rounded-lg border border-zinc-200 dark:border-white/10 bg-white dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-sm font-medium text-zinc-700 dark:text-zinc-200 transition-colors text-center"
        >
          Sign in
        </Link>
      </div>
    </div>
  );
};
