// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "../AuthContext";
import {
  ALIASES_CACHE_KEY,
  type CachedUser,
  setCachedAliases,
  setCachedUser,
  USER_CACHE_KEY,
} from "../cache";

const TestConsumer = () => {
  const { user, isLoading, loadMyDetails, logout } = useAuth();
  return (
    <div>
      <div data-testid="loading">{isLoading ? "true" : "false"}</div>
      <div data-testid="user">{user ? JSON.stringify(user) : "null"}</div>
      <button type="button" onClick={() => void loadMyDetails()}>
        Refresh
      </button>
      <button type="button" onClick={() => void logout()}>
        Logout
      </button>
    </div>
  );
};

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("AuthProvider localStorage cache", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("hydrates cached user immediately while /auth/me is pending, then updates state and cache", async () => {
    const cachedUser: CachedUser = {
      id: "user-1",
      username: "alice",
      email: "old@example.com",
    };
    const freshUser: CachedUser = {
      id: "user-1",
      username: "alice",
      email: "new@example.com",
    };
    setCachedUser(cachedUser);

    let resolveMe!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveMe = resolve;
      }),
    );

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    expect(screen.getByTestId("loading").textContent).toBe("false");
    expect(screen.getByTestId("user").textContent).toBe(
      JSON.stringify(cachedUser),
    );

    await act(async () => {
      resolveMe(jsonResponse(freshUser));
    });

    await waitFor(() => {
      expect(screen.getByTestId("user").textContent).toBe(
        JSON.stringify(freshUser),
      );
    });
    expect(JSON.parse(localStorage.getItem(USER_CACHE_KEY) || "null")).toEqual(
      freshUser,
    );
  });

  it("starts loading on cold start and persists user once /auth/me returns 200", async () => {
    const freshUser: CachedUser = {
      id: "user-1",
      username: "alice",
      email: "alice@example.com",
    };

    let resolveMe!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveMe = resolve;
      }),
    );

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    expect(screen.getByTestId("loading").textContent).toBe("true");
    expect(screen.getByTestId("user").textContent).toBe("null");

    await act(async () => {
      resolveMe(jsonResponse(freshUser));
    });

    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("false");
    });
    expect(screen.getByTestId("user").textContent).toBe(
      JSON.stringify(freshUser),
    );
    expect(JSON.parse(localStorage.getItem(USER_CACHE_KEY) || "null")).toEqual(
      freshUser,
    );
  });

  it("prioritizes clearing localStorage before sending logout request and keeps it cleared if logout fails", async () => {
    setCachedUser({ id: "user-1", username: "alice", email: "a@b.com" });
    setCachedAliases([
      {
        id: "alias-1",
        alias: "shop",
        description: null,
        is_active: true,
        created_at: "2026-06-01T00:00:00.000Z",
      },
    ]);

    let rejectLogout!: (err: Error) => void;
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse({ id: "user-1", username: "alice", email: "a@b.com" }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((_, reject) => {
            rejectLogout = reject;
          }),
      );

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith("/auth/me");
    });

    fireEvent.click(screen.getByRole("button", { name: "Logout" }));

    // Cleared synchronously before the /auth/logout promise settles
    expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();
    expect(localStorage.getItem(ALIASES_CACHE_KEY)).toBeNull();
    expect(screen.getByTestId("user").textContent).toBe("null");
    expect(fetch).toHaveBeenCalledWith("/auth/logout", { method: "POST" });

    await act(async () => {
      rejectLogout(new Error("Network error"));
    });

    expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();
    expect(localStorage.getItem(ALIASES_CACHE_KEY)).toBeNull();
    expect(screen.getByTestId("user").textContent).toBe("null");
  });

  it("ignores stale in-flight /auth/me response if logout occurs before it resolves", async () => {
    setCachedUser({ id: "user-1", username: "alice", email: "a@b.com" });

    let resolveMe!: (value: Response) => void;
    vi.mocked(fetch)
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolveMe = resolve;
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }));

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    expect(screen.getByTestId("user").textContent).toBe("null");
    expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();

    await act(async () => {
      resolveMe(
        jsonResponse({ id: "user-1", username: "alice", email: "a@b.com" }),
      );
    });

    expect(screen.getByTestId("user").textContent).toBe("null");
    expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();
  });

  it("writes newly fetched user to localStorage on manual loadMyDetails() after login", async () => {
    const freshUser: CachedUser = {
      id: "user-2",
      username: "bob",
      email: "bob@example.com",
    };
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ error: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse(freshUser));

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("false");
    });
    expect(screen.getByTestId("user").textContent).toBe("null");

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => {
      expect(screen.getByTestId("user").textContent).toBe(
        JSON.stringify(freshUser),
      );
    });
    expect(JSON.parse(localStorage.getItem(USER_CACHE_KEY) || "null")).toEqual(
      freshUser,
    );
  });

  it("clears corrupted user cache on mount and repopulates from /auth/me", async () => {
    const freshUser: CachedUser = {
      id: "user-1",
      username: "alice",
      email: "alice@example.com",
    };
    localStorage.setItem(USER_CACHE_KEY, "{corrupt");

    let resolveMe!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveMe = resolve;
      }),
    );

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();
    expect(screen.getByTestId("loading").textContent).toBe("true");
    expect(screen.getByTestId("user").textContent).toBe("null");

    await act(async () => {
      resolveMe(jsonResponse(freshUser));
    });

    await waitFor(() => {
      expect(screen.getByTestId("loading").textContent).toBe("false");
    });
    expect(screen.getByTestId("user").textContent).toBe(
      JSON.stringify(freshUser),
    );
    expect(JSON.parse(localStorage.getItem(USER_CACHE_KEY) || "null")).toEqual(
      freshUser,
    );
  });

  it("clears user state and both cache keys when /auth/me returns 401", async () => {
    setCachedUser({ id: "user-1", username: "alice", email: "a@b.com" });
    setCachedAliases([
      {
        id: "alias-1",
        alias: "shop",
        description: null,
        is_active: true,
        created_at: "2026-06-01T00:00:00.000Z",
      },
    ]);

    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ error: "Unauthorized" }, 401),
    );

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("user").textContent).toBe("null");
    });
    expect(localStorage.getItem(USER_CACHE_KEY)).toBeNull();
    expect(localStorage.getItem(ALIASES_CACHE_KEY)).toBeNull();
  });

  it("keeps cached user in state and localStorage on transient network error", async () => {
    const cachedUser: CachedUser = {
      id: "user-1",
      username: "alice",
      email: "a@b.com",
    };
    setCachedUser(cachedUser);
    vi.mocked(fetch).mockRejectedValueOnce(new Error("Network down"));

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith("/auth/me");
    });

    expect(screen.getByTestId("loading").textContent).toBe("false");
    expect(screen.getByTestId("user").textContent).toBe(
      JSON.stringify(cachedUser),
    );
    expect(JSON.parse(localStorage.getItem(USER_CACHE_KEY) || "null")).toEqual(
      cachedUser,
    );
  });

  it("continues functioning when localStorage throws", async () => {
    const freshUser: CachedUser = {
      id: "user-1",
      username: "alice",
      email: "alice@example.com",
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(freshUser))
      .mockResolvedValueOnce(jsonResponse({ success: true }));

    render(
      <AuthProvider>
        <TestConsumer />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("user").textContent).toBe(
        JSON.stringify(freshUser),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Logout" }));

    await waitFor(() => {
      expect(screen.getByTestId("user").textContent).toBe("null");
    });
  });
});
