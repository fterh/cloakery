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
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#157347]/40 dark:focus-visible:ring-[#4cc38a]/40";

  return (
    <div className="w-full py-10 sm:py-16 text-left">
      <section className="grid grid-cols-1 md:grid-cols-12 items-center gap-8 md:gap-10">
        {/* Left Copy Column */}
        <div className="md:col-span-6 lg:col-span-5 space-y-6">
          <h1 className="text-4xl sm:text-5xl lg:text-[52px] font-normal tracking-[-0.025em] leading-[1.06] text-[#141a16] dark:text-[#eaefe9]">
            Disposable email addresses you can reply from
          </h1>

          <p className="text-base sm:text-lg leading-relaxed text-[#556058] dark:text-[#8b968e] max-w-[36rem]">
            Pause or delete aliases at any time. Configurable with advanced
            expiration options.
          </p>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
            <Link
              to="/register"
              className={`h-11 px-5 rounded-lg bg-[#141a16] text-[#fafbf9] hover:bg-[#141a16]/90 dark:bg-[#eaefe9] dark:text-[#111513] dark:hover:bg-[#eaefe9]/90 text-sm font-medium inline-flex items-center justify-center transition-[background-color,transform] ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] ${focusRing}`}
            >
              Create account
            </Link>
            <Link
              to="/login"
              className={`h-11 px-5 rounded-lg border border-[#141a16]/[0.11] dark:border-[#eaefe9]/[0.11] bg-[#e7ebe6] dark:bg-[#202723] hover:bg-[#141a16]/[0.08] dark:hover:bg-[#eaefe9]/[0.12] text-[#141a16] dark:text-[#eaefe9] text-sm font-medium inline-flex items-center justify-center transition-[background-color,transform] ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] ${focusRing}`}
            >
              Sign in
            </Link>
          </div>

          <div className="rounded-lg border border-[#141a16]/[0.11] dark:border-[#eaefe9]/[0.11] bg-[#fafbf9] dark:bg-[#171c19] p-3 space-y-1 text-xs shadow-[0_1px_2px_rgba(20,26,22,0.04)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono font-medium text-[#141a16] dark:text-[#eaefe9]">
                shopping@you.cloakery.io
              </span>
              <span className="font-medium text-[#157347] dark:text-[#4cc38a]">
                Replies stay masked
              </span>
            </div>
            <div className="text-[#556058] dark:text-[#8b968e]">
              ⇄ forwards and replies via{" "}
              <span className="font-mono text-[#39443d] dark:text-[#b9c4bc]">
                you@example.com
              </span>
            </div>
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
