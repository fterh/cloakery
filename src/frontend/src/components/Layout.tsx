import { type ReactNode, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/AuthContext";
import { type ThemePreference, useTheme } from "../lib/ThemeContext";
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
        strokeWidth="1.5"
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
        strokeWidth="1.5"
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
      strokeWidth="1.5"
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
  const isLanding = location.pathname === "/" && !user && !isLoading;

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

  const containerWidth = isLanding ? "max-w-5xl" : "max-w-3xl";
  const focusRing =
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803d]/40 dark:focus-visible:ring-[#4cc38a]/40";

  return (
    <div
      className={`min-h-screen flex flex-col relative overflow-x-hidden font-sans ${
        isLanding
          ? "bg-[#f7f4ee] text-[#1f1b16] dark:bg-[#161513] dark:text-[#efe9de] selection:bg-[#1f1b16] selection:text-[#f7f4ee] dark:selection:bg-[#efe9de] dark:selection:text-[#161513]"
          : "bg-[#fafafa] text-[#171717] dark:bg-[#141415] dark:text-[#ededed] selection:bg-[#171717] selection:text-[#fafafa] dark:selection:bg-[#ededed] dark:selection:text-[#141415]"
      }`}
    >
      <header
        className={`w-full border-b z-10 ${
          isLanding
            ? "border-[#1f1b16]/[0.08] dark:border-[#efe9de]/[0.08]"
            : "border-[#171717]/[0.08] dark:border-[#ededed]/[0.08]"
        }`}
      >
        <div
          className={`w-full ${containerWidth} mx-auto h-14 px-4 sm:px-6 flex justify-between items-center gap-3`}
        >
          <Link
            to="/"
            className={`flex items-center gap-2 rounded-md px-1 py-1 group shrink-0 ${focusRing}`}
          >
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
              className="text-current shrink-0"
              aria-hidden="true"
            >
              <rect x="3" y="5" width="18" height="14" rx="2" />
              <path d="m3 7 9 6 9-6" />
            </svg>
            <span className="text-base font-medium tracking-tight">
              Cloakery
            </span>
          </Link>

          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {!isAuthPage &&
              (isLoading ? (
                <div className="h-8 w-20 bg-[#171717]/[0.06] dark:bg-[#ededed]/[0.06] rounded-lg" />
              ) : user ? (
                <>
                  <span className="text-xs font-mono text-[#737373] dark:text-[#85858b] truncate max-w-32 sm:max-w-48">
                    {user.username}
                  </span>
                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={isLoggingOut}
                    className={`h-8 px-3 rounded-lg border border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] bg-white dark:bg-[#19191b] hover:bg-[#f4f4f5] dark:hover:bg-[#232325] disabled:opacity-60 disabled:cursor-not-allowed text-xs font-medium text-[#525252] dark:text-[#a1a1a6] inline-flex items-center gap-2 transition-colors ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] cursor-pointer shrink-0 ${focusRing}`}
                  >
                    {isLoggingOut && <Spinner size={16} />}
                    <span>Logout</span>
                  </button>
                </>
              ) : (
                <>
                  <Link
                    to="/login"
                    className={`h-8 px-3 rounded-lg inline-flex items-center text-xs sm:text-sm font-medium transition-colors ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      isLanding
                        ? "text-[#5e554a] dark:text-[#aaa398] hover:text-[#1f1b16] dark:hover:text-[#efe9de]"
                        : "text-[#525252] dark:text-[#a1a1a6] hover:text-[#171717] dark:hover:text-[#ededed]"
                    } ${focusRing}`}
                  >
                    Sign in
                  </Link>
                  <Link
                    to="/register"
                    className={`h-8 px-4 rounded-lg inline-flex items-center text-xs sm:text-sm font-medium transition-colors ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] ${
                      isLanding
                        ? "bg-[#1f1b16] text-[#fdfbf7] hover:bg-[#1f1b16]/90 dark:bg-[#efe9de] dark:text-[#161513] dark:hover:bg-[#efe9de]/90"
                        : "bg-[#171717] text-white hover:bg-[#171717]/90 dark:bg-[#ededed] dark:text-[#141415] dark:hover:bg-[#ededed]/90"
                    } ${focusRing}`}
                  >
                    Create account
                  </Link>
                </>
              ))}

            <button
              type="button"
              onClick={cycleTheme}
              aria-label={themeLabel}
              title={themeLabel}
              className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center transition-colors ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer shrink-0 ${
                isLanding
                  ? "border-[#1f1b16]/[0.08] dark:border-[#efe9de]/[0.08] text-[#7b7266] dark:text-[#8a847a] hover:text-[#1f1b16] dark:hover:text-[#efe9de] hover:bg-[#efe9df] dark:hover:bg-[#262421]"
                  : "border-[#171717]/[0.08] dark:border-[#ededed]/[0.08] text-[#737373] dark:text-[#85858b] hover:text-[#171717] dark:hover:text-[#ededed] hover:bg-[#f4f4f5] dark:hover:bg-[#232325]"
              } ${focusRing}`}
            >
              <ThemeIcon theme={theme} />
            </button>
          </div>
        </div>
      </header>

      <main
        className={`flex-grow flex flex-col items-center ${
          isDashboard ? "justify-start" : "justify-center"
        } px-4 sm:px-6 relative z-10 w-full ${containerWidth} mx-auto text-center`}
      >
        {children}
      </main>
    </div>
  );
};
