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

  it("blocks form submission and shows validation message when username is empty without calling fetch", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(<Login />);

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    fireEvent.submit(usernameInput.closest("form") as HTMLFormElement);

    expect(screen.getByText("Enter your username to sign in.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("initiates passkey sign-in when submitted via form", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ challenge: "abc" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ verified: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(startAuthentication).mockResolvedValueOnce({
      id: "cred-1",
    } as never);

    render(<Login />);

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    fireEvent.change(usernameInput, { target: { value: "alex" } });
    fireEvent.submit(usernameInput.closest("form") as HTMLFormElement);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith("/");
    });
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/auth/login/options", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "alex" }),
    });
  });

  it("displays plain-language passkey progress states without WebAuthn jargon", async () => {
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

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    fireEvent.change(usernameInput, { target: { value: "alex" } });
    fireEvent.submit(usernameInput.closest("form") as HTMLFormElement);

    expect(screen.getByText("Preparing passkey...")).toBeTruthy();

    resolveOptions(
      new Response(JSON.stringify({ challenge: "abc" }), {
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
      new Response(JSON.stringify({ verified: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Signed in, redirecting...")).toBeTruthy();
    });
  });

  it("uses 16px base font size on mobile for the username input to prevent auto-zoom", () => {
    render(<Login />);

    const usernameInput = screen.getByLabelText("Username");
    expect(usernameInput.className).toContain("text-base");
    expect(usernameInput.className).toContain("sm:text-sm");
  });
});
