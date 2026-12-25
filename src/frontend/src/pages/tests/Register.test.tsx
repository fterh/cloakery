// @vitest-environment jsdom

import { startRegistration } from "@simplewebauthn/browser";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Register } from "../Register";

vi.mock("@simplewebauthn/browser", () => ({
  startRegistration: vi.fn(),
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

vi.mock("../../lib/AuthContext", () => ({
  useAuth: () => ({
    loadMyDetails: vi.fn().mockResolvedValue(undefined),
  }),
}));

describe("Register", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("renders empty inputs with placeholders and disables submit until both username and email are valid", () => {
    render(<Register />);

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    const emailInput = screen.getByLabelText(
      "Email address",
    ) as HTMLInputElement;
    const button = screen.getByRole("button", {
      name: "Create account with passkey",
    }) as HTMLButtonElement;

    expect(usernameInput.value).toBe("");
    expect(emailInput.value).toBe("");
    expect(button.disabled).toBe(true);

    fireEvent.change(usernameInput, { target: { value: "alex" } });
    expect(button.disabled).toBe(true);

    fireEvent.change(emailInput, { target: { value: "alex@example.com" } });
    expect(button.disabled).toBe(false);
  });

  it("updates the live subdomain preview as the user types and auto-lowercases uppercase input", () => {
    render(<Register />);

    expect(screen.getByText("your-alias@username.cloakery.io")).toBeTruthy();

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    fireEvent.change(usernameInput, { target: { value: "Alice-Dev" } });

    expect(usernameInput.value).toBe("alice-dev");
    expect(usernameInput.getAttribute("aria-invalid")).toBe("false");
    expect(screen.getByText("your-alias@alice-dev.cloakery.io")).toBeTruthy();
  });

  it("shows username error and disables submit for underscore username fterh_dev", () => {
    render(<Register />);

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    const emailInput = screen.getByLabelText(
      "Email address",
    ) as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: "alex@example.com" } });
    fireEvent.change(usernameInput, { target: { value: "fterh_dev" } });

    expect(usernameInput.className).toContain("border-red-500");
    expect(usernameInput.getAttribute("aria-invalid")).toBe("true");
    expect(
      screen.getByText(/lowercase letters, numbers, and hyphens only/i),
    ).toBeTruthy();

    const button = screen.getByRole("button", {
      name: "Create account with passkey",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("shows email error and disables submit for invalid email", () => {
    render(<Register />);

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    const emailInput = screen.getByLabelText(
      "Email address",
    ) as HTMLInputElement;
    fireEvent.change(usernameInput, { target: { value: "alex" } });
    fireEvent.change(emailInput, { target: { value: "not-an-email" } });

    expect(emailInput.className).toContain("border-red-500");
    expect(emailInput.getAttribute("aria-invalid")).toBe("true");
    expect(
      screen.getByText("Please enter a valid email address."),
    ).toBeTruthy();

    const button = screen.getByRole("button", {
      name: "Create account with passkey",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("clears username error and enables submit for valid hyphenated username fterh-dev", () => {
    render(<Register />);

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    const emailInput = screen.getByLabelText(
      "Email address",
    ) as HTMLInputElement;
    const button = screen.getByRole("button", {
      name: "Create account with passkey",
    }) as HTMLButtonElement;

    fireEvent.change(emailInput, { target: { value: "alex@example.com" } });
    fireEvent.change(usernameInput, { target: { value: "fterh_dev" } });
    expect(button.disabled).toBe(true);

    fireEvent.change(usernameInput, { target: { value: "fterh-dev" } });
    expect(usernameInput.className).not.toContain("border-red-500");
    expect(usernameInput.getAttribute("aria-invalid")).toBe("false");
    expect(
      screen.queryByText(/lowercase letters, numbers, and hyphens only/i),
    ).toBeNull();
    expect(button.disabled).toBe(false);
  });

  it("submits via form Enter/submit and surfaces registration errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Username already taken" }), {
          status: 409,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    render(<Register />);

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    const emailInput = screen.getByLabelText(
      "Email address",
    ) as HTMLInputElement;

    fireEvent.change(usernameInput, { target: { value: "alex" } });
    fireEvent.change(emailInput, { target: { value: "alex@example.com" } });
    fireEvent.submit(emailInput.closest("form") as HTMLFormElement);

    await waitFor(() => {
      expect(screen.getByText(/Username already taken/)).toBeTruthy();
    });
    expect(fetch).toHaveBeenCalledWith("/auth/register/options", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "alex", email: "alex@example.com" }),
    });
  });

  it("displays plain-language passkey progress states during registration", async () => {
    let resolveOptions!: (res: Response) => void;
    let resolveAttestation!: (val: never) => void;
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
    vi.mocked(startRegistration).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAttestation = resolve as (val: never) => void;
        }),
    );

    render(<Register />);

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    const emailInput = screen.getByLabelText(
      "Email address",
    ) as HTMLInputElement;
    fireEvent.change(usernameInput, { target: { value: "alex" } });
    fireEvent.change(emailInput, { target: { value: "alex@example.com" } });
    fireEvent.submit(emailInput.closest("form") as HTMLFormElement);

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

    resolveAttestation({ id: "cred-1" } as never);
    await waitFor(() => {
      expect(screen.getByText("Creating account...")).toBeTruthy();
    });

    resolveVerify(
      new Response(JSON.stringify({ verified: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await waitFor(() => {
      expect(screen.getByText("Account created, redirecting...")).toBeTruthy();
    });
    expect(mockNavigate).toHaveBeenCalledWith("/");
  });

  it("uses 16px base font size on mobile for username and email inputs to prevent auto-zoom", () => {
    render(<Register />);

    const usernameInput = screen.getByLabelText("Username");
    const emailInput = screen.getByLabelText("Email address");

    for (const input of [usernameInput, emailInput]) {
      expect(input.className).toContain("text-base");
      expect(input.className).toContain("sm:text-sm");
    }
  });
});
