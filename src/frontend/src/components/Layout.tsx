import { type ReactNode, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/AuthContext";
import { type ThemePreference, useTheme } from "../lib/ThemeContext";
import { Glows } from "./Glows";
import { Spinner } from "./Spinner";

interface LayoutProps {
  children: ReactNode;
}

const THEME_LABELS: Record<ThemePreference, { current: string; next: string }> =
  {
    system: { current: "System", next: "Light" },
    light: { current: "Light", next: "Dark" },
    dark: { current: "Dark", next: "System" },
  };

const ThemeIcon = ({ theme }: { theme: ThemePreference }) => {
  if (theme === "light") {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2" />
        <path d="M12 20v2" />
        <path d="m4.93 4.93 1.41 1.41" />
        <path d="m17.66 17.66 1.41 1.41" />
        <path d="M2 12h2" />
        <path d="M20 12h2" />
        <path d="m6.34 17.66-1.41 1.41" />
        <path d="m19.07 4.93-1.41 1.41" />
      </svg>
    );
  }

  if (theme === "dark") {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
      </svg>
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect width="20" height="14" x="2" y="3" rx="2" />
      <line x1="8" x2="16" y1="21" y2="21" />
      <line x1="12" x2="12" y1="17" y2="21" />
    </svg>
  );
};

export const Layout = ({ children }: LayoutProps) => {
  const { user, logout, isLoading } = useAuth();
  const { theme, cycleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const isRegister = location.pathname === "/register";
  const isLogin = location.pathname === "/login";
  const isAuthPage = isRegister || isLogin;
  const isDashboard = location.pathname === "/" && Boolean(user);

  const themeLabel = `Theme: ${THEME_LABELS[theme].current} — click to switch to ${THEME_LABELS[theme].next}`;

  const handleLogout = async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      await logout();
      navigate("/");
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col relative overflow-x-hidden font-sans bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100 selection:bg-zinc-900 selection:text-zinc-50 dark:selection:bg-zinc-100 dark:selection:text-zinc-950 transition-colors">
      <Glows />

      <header className="w-full border-b border-zinc-200/80 dark:border-white/[0.06] z-10">
        <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-3.5 flex justify-between items-center gap-3">
          <Link to="/" className="flex items-center gap-2 group shrink-0">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-zinc-900 dark:text-zinc-100 shrink-0"
              aria-hidden="true"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <path d="M9 12l2 2 4-4" />
            </svg>
            <span className="text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 group-hover:text-zinc-700 dark:group-hover:text-white transition-colors">
              Cloakery
            </span>
          </Link>

          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={themeLabel}
              title={themeLabel}
              className="p-2 rounded-lg border border-zinc-200 dark:border-white/10 bg-white dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.08] text-zinc-600 dark:text-zinc-300 transition-colors cursor-pointer shrink-0"
            >
              <ThemeIcon theme={theme} />
            </button>

            {!isAuthPage &&
              (isLoading ? (
                <div className="h-8 w-20 bg-zinc-200 dark:bg-zinc-800 rounded-lg animate-pulse" />
              ) : user ? (
                <>
                  <span className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 truncate max-w-[110px] sm:max-w-[180px]">
                    <span className="text-zinc-800 dark:text-zinc-200 font-medium">
                      {user.username}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={isLoggingOut}
                    className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-white/10 bg-white dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.08] disabled:opacity-60 disabled:cursor-not-allowed text-xs font-medium text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                  >
                    {isLoggingOut && <Spinner size={13} />}
                    <span>Logout</span>
                  </button>
                </>
              ) : (
                <>
                  <Link
                    to="/login"
                    className="px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white transition-colors"
                  >
                    Sign in
                  </Link>
                  <Link
                    to="/register"
                    className="px-3 py-1.5 rounded-lg bg-zinc-900 text-zinc-50 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs sm:text-sm font-medium transition-colors"
                  >
                    Register
                  </Link>
                </>
              ))}
          </div>
        </div>
      </header>

      <main
        className={`flex-grow flex flex-col items-center ${isDashboard ? "justify-start" : "justify-center"} px-4 sm:px-6 relative z-10 w-full max-w-3xl mx-auto text-center`}
      >
        {children}
      </main>
    </div>
  );
};
