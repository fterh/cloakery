import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type CachedUser,
  clearCache,
  getCachedUser,
  setCachedUser,
} from "./cache";

type User = CachedUser;

interface AuthContextType {
  isLoading: boolean;
  loadMyDetails: () => Promise<void>;
  logout: () => Promise<void>;
  user: User | null;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [initialCachedUser] = useState<User | null>(() => getCachedUser());
  const [user, setUser] = useState<User | null>(initialCachedUser);
  const [loading, setLoading] = useState(initialCachedUser === null);
  const authEpochRef = useRef(0);

  const loadMyDetails = useCallback(async () => {
    const epoch = ++authEpochRef.current;
    try {
      const resp = await fetch("/auth/me");
      if (epoch !== authEpochRef.current) return;

      if (resp.ok) {
        const data: User = await resp.json();
        if (epoch !== authEpochRef.current) return;
        setUser(data);
        setCachedUser(data);
      } else {
        clearCache();
        setUser(null);
      }
    } catch (err) {
      if (epoch !== authEpochRef.current) return;
      console.error("Auth refresh failed: ", err);
      // Keep cached user state on transient network failures
    } finally {
      if (epoch === authEpochRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadMyDetails();
  }, [loadMyDetails]);

  const logout = async () => {
    authEpochRef.current++;
    clearCache();
    setUser(null);
    setLoading(false);
    try {
      await fetch("/auth/logout", { method: "POST" });
    } catch (err) {
      console.error("Logout failed: ", err);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        isLoading: loading,
        loadMyDetails: loadMyDetails,
        logout,
        user,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
