// @vitest-environment jsdom

import { startAuthentication } from "@simplewebauthn/browser";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Login } from "../Login";

vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication: vi.fn(),
}));

const mockNavigate = vi.fn();
vi.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

const mockRefresh = vi.fn().mockResolvedValue(undefined);
vi.mock("../../lib/AuthContext", () => ({
  useAuth: () => ({
    loadMyDetails: mockRefresh,
  }),
}));

describe("Login", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("renders a single passkey button with no username input", () => {
    render(<Login />);

    expect(screen.queryByLabelText("Username")).toBeNull();
    expect(screen.getByText("Choose a passkey to continue")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Sign in with passkey" }),
    ).toBeTruthy();
  });

  it("executes one-step discoverable passkey sign-in and strips challengeId from optionsJSON", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            challenge: "abc",
            rpId: "localhost",
            challengeId: "cid-1",
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(startAuthentication).mockResolvedValueOnce({
      id: "cred-1",
    } as never);

    render(<Login />);

    fireEvent.click(
      screen.getByRole("button", { name: "Sign in with passkey" }),
    );

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith("/");
    });

    expect(fetchMock).toHaveBeenNthCalledWith(1, "/auth/login/options", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(startAuthentication).toHaveBeenCalledWith({
      optionsJSON: { challenge: "abc", rpId: "localhost" },
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/auth/login/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challengeId: "cid-1",
        response: { id: "cred-1" },
      }),
    });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("displays plain-language progress states and disables button during sign-in", async () => {
    let resolveOptions!: (res: Response) => void;
    let resolveAssertion!: (val: never) => void;
    let resolveVerify!: (res: Response) => void;

    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveOptions = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveVerify = resolve;
          }),
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(startAuthentication).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAssertion = resolve as (val: never) => void;
        }),
    );

    render(<Login />);

    const button = screen.getByRole("button", {
      name: "Sign in with passkey",
    }) as HTMLButtonElement;
    fireEvent.click(button);
    fireEvent.click(button);

    expect(button.disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Preparing passkey...")).toBeTruthy();

    resolveOptions(
      new Response(JSON.stringify({ challenge: "abc", challengeId: "cid-1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Confirm with your passkey...")).toBeTruthy();
    });

    resolveAssertion({ id: "cred-1" } as never);
    await waitFor(() => {
      expect(screen.getByText("Signing in...")).toBeTruthy();
    });

    resolveVerify(
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Signed in, redirecting...")).toBeTruthy();
    });
  });

  it.each([
    [
      "NotAllowedError",
      () => {
        const err = new Error(
          "The operation either timed out or was not allowed.",
        );
        err.name = "NotAllowedError";
        return err;
      },
    ],
    [
      "ERROR_CEREMONY_ABORTED",
      () => {
        const err = new Error("Authentication ceremony was aborted");
        (err as { code?: string }).code = "ERROR_CEREMONY_ABORTED";
        return err;
      },
    ],
  ])("shows plain-language message on %s and allows retry", async (_label, makeError) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ challenge: "abc", challengeId: "cid-1" }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ challenge: "def", challengeId: "cid-2" }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(startAuthentication)
      .mockRejectedValueOnce(makeError())
      .mockResolvedValueOnce({ id: "cred-1" } as never);

    render(<Login />);

    const button = screen.getByRole("button", {
      name: "Sign in with passkey",
    }) as HTMLButtonElement;
    fireEvent.click(button);

    await waitFor(() => {
      expect(
        screen.getByText("Passkey sign-in was canceled. Try again when ready."),
      ).toBeTruthy();
    });
    expect(button.disabled).toBe(false);
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.click(button);
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith("/");
    });
  });

  it("shows clean JSON error message from /auth/login/options", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Service unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    render(<Login />);

    fireEvent.click(
      screen.getByRole("button", { name: "Sign in with passkey" }),
    );

    await waitFor(() => {
      expect(screen.getByText("Service unavailable")).toBeTruthy();
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("shows fallback status message for non-JSON error from /auth/login/options", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response("Bad Gateway", {
          status: 502,
          headers: { "Content-Type": "text/plain" },
        }),
      ),
    );

    render(<Login />);

    fireEvent.click(
      screen.getByRole("button", { name: "Sign in with passkey" }),
    );

    await waitFor(() => {
      expect(
        screen.getByText("Server returned error (502): Bad Gateway"),
      ).toBeTruthy();
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("shows error when /auth/login/options omits challengeId", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ challenge: "abc" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    render(<Login />);

    fireEvent.click(
      screen.getByRole("button", { name: "Sign in with passkey" }),
    );

    await waitFor(() => {
      expect(
        screen.getByText("Invalid login options from server"),
      ).toBeTruthy();
    });
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("shows clean JSON error message from /auth/login/verify", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ challenge: "abc", challengeId: "cid-1" }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          ),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: "invalid credential" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          }),
        ),
    );
    vi.mocked(startAuthentication).mockResolvedValueOnce({
      id: "cred-1",
    } as never);

    render(<Login />);

    fireEvent.click(
      screen.getByRole("button", { name: "Sign in with passkey" }),
    );

    await waitFor(() => {
      expect(screen.getByText("invalid credential")).toBeTruthy();
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("shows fallback status message for non-JSON error from /auth/login/verify", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ challenge: "abc", challengeId: "cid-1" }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          ),
        )
        .mockResolvedValueOnce(
          new Response("Gateway Timeout", {
            status: 504,
            headers: { "Content-Type": "text/plain" },
          }),
        ),
    );
    vi.mocked(startAuthentication).mockResolvedValueOnce({
      id: "cred-1",
    } as never);

    render(<Login />);

    fireEvent.click(
      screen.getByRole("button", { name: "Sign in with passkey" }),
    );

    await waitFor(() => {
      expect(
        screen.getByText("Server returned error (504): Gateway Timeout"),
      ).toBeTruthy();
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
