// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { generateSlug } from "random-word-slugs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dashboard } from "../Dashboard";

vi.mock("random-word-slugs", () => ({
  generateSlug: vi.fn(),
}));

vi.mock("../../lib/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "user-1", username: "alice", email: "alice@example.com" },
    isLoading: false,
    loadMyDetails: vi.fn(),
    logout: vi.fn(),
  }),
}));

interface MockAlias {
  id: string;
  alias: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
}

const makeAlias = (alias: string, id = `id-${alias}`): MockAlias => ({
  id,
  alias,
  description: null,
  is_active: true,
  created_at: "2026-06-01T00:00:00.000Z",
});

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("Dashboard", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("pre-populates a generated lowercase slug on initial load when there are no existing aliases", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse([]));
    vi.mocked(generateSlug).mockReturnValue("Happy-Cat");

    render(<Dashboard />);

    const aliasInput = screen.getByPlaceholderText(
      "Alias name",
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(aliasInput.value).toBe("happy-cat");
    });

    expect(screen.getByRole("button", { name: "Regenerate" })).toBeTruthy();
    expect(screen.queryByText("This alias is already taken.")).toBeNull();
    const createButton = screen.getByRole("button", {
      name: "Create",
    }) as HTMLButtonElement;
    expect(createButton.disabled).toBe(false);
  });

  it("pre-populates with a unique slug when initial generation collides with existing aliases", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse([makeAlias("taken-slug")]));
    vi.mocked(generateSlug)
      .mockReturnValueOnce("taken-slug")
      .mockReturnValueOnce("fresh-slug");

    render(<Dashboard />);

    const aliasInput = screen.getByPlaceholderText(
      "Alias name",
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(aliasInput.value).toBe("fresh-slug");
    });
    expect(generateSlug).toHaveBeenCalledTimes(2);
  });

  it("replaces generated or custom input with a new unique slug when Regenerate is clicked", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse([makeAlias("taken-slug")]));
    vi.mocked(generateSlug)
      .mockReturnValueOnce("initial-slug")
      .mockReturnValueOnce("taken-slug")
      .mockReturnValueOnce("new-slug");

    render(<Dashboard />);

    const aliasInput = screen.getByPlaceholderText(
      "Alias name",
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(aliasInput.value).toBe("initial-slug");
    });

    fireEvent.change(aliasInput, { target: { value: "my-custom" } });
    expect(aliasInput.value).toBe("my-custom");

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(aliasInput.value).toBe("new-slug");
  });

  it("automatically converts uppercase and mixed-case input to lowercase", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse([]));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    const aliasInput = screen.getByPlaceholderText(
      "Alias name",
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(aliasInput.value).toBe("initial-slug");
    });

    fireEvent.change(aliasInput, { target: { value: "MyCustom-Alias" } });
    expect(aliasInput.value).toBe("mycustom-alias");
  });

  it("clears description and generates a fresh unique slug after creating an alias", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ id: "1" }, 201))
      .mockResolvedValueOnce(jsonResponse([makeAlias("custom-alias")]));
    vi.mocked(generateSlug)
      .mockReturnValueOnce("initial-slug")
      .mockReturnValueOnce("custom-alias")
      .mockReturnValueOnce("next-unique-slug");

    render(<Dashboard />);

    const aliasInput = screen.getByPlaceholderText(
      "Alias name",
    ) as HTMLInputElement;
    const descInput = screen.getByPlaceholderText(
      "Description (optional)",
    ) as HTMLInputElement;

    await waitFor(() => {
      expect(aliasInput.value).toBe("initial-slug");
    });

    fireEvent.change(aliasInput, { target: { value: "custom-alias" } });
    fireEvent.change(descInput, { target: { value: "Online shopping" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(aliasInput.value).toBe("next-unique-slug");
    });
    expect(descInput.value).toBe("");
  });

  it("flags taken aliases with a red border, warning message, and disabled Create button", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse([makeAlias("shopping")]));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    const aliasInput = screen.getByPlaceholderText(
      "Alias name",
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(aliasInput.value).toBe("initial-slug");
    });

    fireEvent.change(aliasInput, { target: { value: "shopping" } });

    expect(aliasInput.className).toContain("border-red-500");
    expect(screen.getByText("This alias is already taken.")).toBeTruthy();
    const createButton = screen.getByRole("button", {
      name: "Create",
    }) as HTMLButtonElement;
    expect(createButton.disabled).toBe(true);
  });

  it("clears collision warning when editing to a non-conflicting alias or clicking Regenerate", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse([makeAlias("shopping")]));
    vi.mocked(generateSlug)
      .mockReturnValueOnce("initial-slug")
      .mockReturnValueOnce("fresh-slug");

    render(<Dashboard />);

    const aliasInput = screen.getByPlaceholderText(
      "Alias name",
    ) as HTMLInputElement;
    const createButton = screen.getByRole("button", {
      name: "Create",
    }) as HTMLButtonElement;

    await waitFor(() => {
      expect(aliasInput.value).toBe("initial-slug");
    });

    fireEvent.change(aliasInput, { target: { value: "shopping" } });
    expect(screen.getByText("This alias is already taken.")).toBeTruthy();
    expect(createButton.disabled).toBe(true);

    fireEvent.change(aliasInput, { target: { value: "shopping-2" } });
    expect(screen.queryByText("This alias is already taken.")).toBeNull();
    expect(aliasInput.className).toContain("border-slate-700");
    expect(createButton.disabled).toBe(false);

    fireEvent.change(aliasInput, { target: { value: "shopping" } });
    expect(createButton.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(aliasInput.value).toBe("fresh-slug");
    expect(screen.queryByText("This alias is already taken.")).toBeNull();
    expect(aliasInput.className).toContain("border-slate-700");
    expect(createButton.disabled).toBe(false);
  });

  it("detects collision case-insensitively when uppercase input matches a stored mixed-case alias", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse([makeAlias("Shopping")]));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    const aliasInput = screen.getByPlaceholderText(
      "Alias name",
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(aliasInput.value).toBe("initial-slug");
    });

    fireEvent.change(aliasInput, { target: { value: "SHOPPING" } });

    expect(aliasInput.value).toBe("shopping");
    expect(screen.getByText("This alias is already taken.")).toBeTruthy();
    const createButton = screen.getByRole("button", {
      name: "Create",
    }) as HTMLButtonElement;
    expect(createButton.disabled).toBe(true);
  });

  it("clears a stale generation error on a subsequent successful Regenerate click", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse([makeAlias("taken-slug")]));
    vi.mocked(generateSlug).mockReturnValueOnce("initial-slug");

    render(<Dashboard />);

    const aliasInput = screen.getByPlaceholderText(
      "Alias name",
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(aliasInput.value).toBe("initial-slug");
    });

    vi.mocked(generateSlug).mockReturnValue("taken-slug");
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(
      screen.getByText(
        "Failed to generate a unique alias locally. Please try again.",
      ),
    ).toBeTruthy();

    vi.mocked(generateSlug).mockReturnValue("recovered-slug");
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(aliasInput.value).toBe("recovered-slug");
    expect(
      screen.queryByText(
        "Failed to generate a unique alias locally. Please try again.",
      ),
    ).toBeNull();
  });

  it("does not show a collision warning when the alias input is empty", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse([makeAlias("shopping")]));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    const aliasInput = screen.getByPlaceholderText(
      "Alias name",
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(aliasInput.value).toBe("initial-slug");
    });

    fireEvent.change(aliasInput, { target: { value: "" } });

    expect(aliasInput.value).toBe("");
    expect(screen.queryByText("This alias is already taken.")).toBeNull();
  });
});
