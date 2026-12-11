// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Register } from "../Register";

vi.mock("@simplewebauthn/browser", () => ({
  startRegistration: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("../../lib/AuthContext", () => ({
  useAuth: () => ({
    loadMyDetails: vi.fn(),
  }),
}));

describe("Register", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("enables the Register button with valid default inputs", () => {
    render(<Register />);

    const button = screen.getByRole("button", {
      name: "Register with Passkey",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it("shows username error and disables Register button for underscore username fterh_dev", () => {
    render(<Register />);

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    fireEvent.change(usernameInput, { target: { value: "fterh_dev" } });

    expect(usernameInput.className).toContain("border-red-500");
    expect(
      screen.getByText(/lowercase letters, numbers, and hyphens only/i),
    ).toBeTruthy();

    const button = screen.getByRole("button", {
      name: "Register with Passkey",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("auto-lowercases uppercase username input", () => {
    render(<Register />);

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    fireEvent.change(usernameInput, { target: { value: "Alice-Dev" } });

    expect(usernameInput.value).toBe("alice-dev");
    expect(usernameInput.className).toContain("border-zinc-300");

    const button = screen.getByRole("button", {
      name: "Register with Passkey",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it("shows email error and disables Register button for invalid email", () => {
    render(<Register />);

    const emailInput = screen.getByLabelText(
      "Email Address",
    ) as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: "not-an-email" } });

    expect(emailInput.className).toContain("border-red-500");
    expect(
      screen.getByText("Please enter a valid email address."),
    ).toBeTruthy();

    const button = screen.getByRole("button", {
      name: "Register with Passkey",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("clears username error and enables Register button for valid hyphenated username fterh-dev", () => {
    render(<Register />);

    const usernameInput = screen.getByLabelText("Username") as HTMLInputElement;
    const button = screen.getByRole("button", {
      name: "Register with Passkey",
    }) as HTMLButtonElement;

    fireEvent.change(usernameInput, { target: { value: "fterh_dev" } });
    expect(button.disabled).toBe(true);

    fireEvent.change(usernameInput, { target: { value: "fterh-dev" } });
    expect(usernameInput.className).toContain("border-zinc-300");
    expect(
      screen.queryByText(/lowercase letters, numbers, and hyphens only/i),
    ).toBeNull();
    expect(button.disabled).toBe(false);
  });
});
