import { Link } from "react-router-dom";
import { GlyphHeroCanvas } from "../components/GlyphHeroCanvas";
import { useAuth } from "../lib/AuthContext";
import { Dashboard } from "./Dashboard";

export const Landing = () => {
  const { user, isLoading } = useAuth();

  if (isLoading) return null;

  if (user) {
    return <Dashboard />;
  }

  const focusRing =
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803d]/40 dark:focus-visible:ring-[#4cc38a]/40";

  return (
    <div className="w-full py-10 sm:py-16 text-left">
      <section className="grid grid-cols-1 md:grid-cols-12 items-center gap-8 md:gap-10">
        {/* Left Copy Column */}
        <div className="md:col-span-6 lg:col-span-5 space-y-6">
          <h1 className="text-4xl sm:text-5xl lg:text-[52px] font-normal tracking-[-0.025em] leading-[1.06] text-[#1f1b16] dark:text-[#efe9de]">
            Create and manage disposable email addresses
          </h1>

          <p className="text-base sm:text-lg leading-relaxed text-[#5e554a] dark:text-[#aaa398] max-w-[36rem]">
            Forward emails to your real inbox without exposing your email
            address. Pause or delete any alias at any time.
          </p>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
            <Link
              to="/register"
              className={`h-11 px-5 rounded-lg bg-[#1f1b16] text-[#fdfbf7] hover:bg-[#1f1b16]/90 dark:bg-[#efe9de] dark:text-[#161513] dark:hover:bg-[#efe9de]/90 text-sm font-medium inline-flex items-center justify-center transition-[background-color,transform] ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] ${focusRing}`}
            >
              Create account
            </Link>
            <Link
              to="/login"
              className={`h-11 px-5 rounded-lg border border-[#1f1b16]/[0.09] dark:border-[#efe9de]/[0.09] bg-[#efe9df] dark:bg-[#262421] hover:bg-[#1f1b16]/[0.08] dark:hover:bg-[#efe9de]/[0.12] text-[#1f1b16] dark:text-[#efe9de] text-sm font-medium inline-flex items-center justify-center transition-[background-color,transform] ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] ${focusRing}`}
            >
              Sign in
            </Link>
          </div>
        </div>

        {/* Right @-Glyph Envelope Column */}
        <div
          className="md:col-span-6 lg:col-span-7 w-full aspect-[4/3] md:aspect-[16/11]"
          aria-hidden="true"
        >
          <GlyphHeroCanvas />
        </div>
      </section>
    </div>
  );
};
