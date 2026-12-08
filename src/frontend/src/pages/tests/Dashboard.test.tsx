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

const mockUseAuth = vi.fn();

vi.mock("../../lib/AuthContext", () => ({
  useAuth: () => mockUseAuth(),
}));

interface MockAlias {
  id: string;
  alias: string;
  description: string | null;
  is_active: boolean;
  emails_forwarded?: number;
  spam_blocked?: number;
  created_at: string;
}

const makeAlias = (
  alias: string,
  id = `id-${alias}`,
  description: string | null = null,
  stats?: { emails_forwarded?: number; spam_blocked?: number },
): MockAlias => ({
  id,
  alias,
  description,
  is_active: true,
  ...(stats?.emails_forwarded !== undefined && {
    emails_forwarded: stats.emails_forwarded,
  }),
  ...(stats?.spam_blocked !== undefined && {
    spam_blocked: stats.spam_blocked,
  }),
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
    mockUseAuth.mockReturnValue({
      user: { id: "user-1", username: "alice", email: "alice@example.com" },
      isLoading: false,
      loadMyDetails: vi.fn(),
      logout: vi.fn(),
    });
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

  it("opens edit mode with existing description, saves via PATCH, refreshes list, and renders updated description", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse([makeAlias("shopping", "alias-1", "Online stores")]),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(
        jsonResponse([makeAlias("shopping", "alias-1", "Updated description")]),
      );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("Online stores")).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit description for shopping" }),
    );

    const editInput = screen.getByLabelText(
      "Edit description",
    ) as HTMLInputElement;
    expect(editInput.value).toBe("Online stores");

    fireEvent.change(editInput, { target: { value: "Updated description" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByText("Updated description")).toBeTruthy();
    });

    expect(screen.queryByLabelText("Edit description")).toBeNull();
    expect(fetch).toHaveBeenNthCalledWith(2, "/aliases/alias-1", {
      method: "PATCH",
      body: JSON.stringify({ description: "Updated description" }),
    });
    expect(fetch).toHaveBeenNthCalledWith(3, "/aliases");
  });

  it("handles null description when editing and allows clearing an existing description to empty string", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse([makeAlias("shopping", "alias-1", null)]),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(
        jsonResponse([makeAlias("shopping", "alias-1", "Retail sites")]),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(
        jsonResponse([makeAlias("shopping", "alias-1", "")]),
      );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Edit description for shopping" }),
      ).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit description for shopping" }),
    );

    let editInput = screen.getByLabelText(
      "Edit description",
    ) as HTMLInputElement;
    expect(editInput.value).toBe("");

    fireEvent.change(editInput, { target: { value: "Retail sites" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByText("Retail sites")).toBeTruthy();
    });
    expect(fetch).toHaveBeenNthCalledWith(2, "/aliases/alias-1", {
      method: "PATCH",
      body: JSON.stringify({ description: "Retail sites" }),
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit description for shopping" }),
    );
    editInput = screen.getByLabelText("Edit description") as HTMLInputElement;
    expect(editInput.value).toBe("Retail sites");

    fireEvent.change(editInput, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.queryByLabelText("Edit description")).toBeNull();
    });
    expect(fetch).toHaveBeenNthCalledWith(4, "/aliases/alias-1", {
      method: "PATCH",
      body: JSON.stringify({ description: "" }),
    });
  });

  it("submits on form Enter/submit and cancels on Escape without calling PATCH", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse([makeAlias("shopping", "alias-1", "Initial desc")]),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(
        jsonResponse([makeAlias("shopping", "alias-1", "Saved via submit")]),
      );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("Initial desc")).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit description for shopping" }),
    );
    let editInput = screen.getByLabelText(
      "Edit description",
    ) as HTMLInputElement;
    fireEvent.change(editInput, { target: { value: "Unsaved change" } });
    fireEvent.keyDown(editInput, { key: "Escape" });

    expect(screen.queryByLabelText("Edit description")).toBeNull();
    expect(screen.getByText("Initial desc")).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Edit description for shopping" }),
    );
    editInput = screen.getByLabelText("Edit description") as HTMLInputElement;
    fireEvent.change(editInput, { target: { value: "Saved via submit" } });
    fireEvent.submit(editInput);

    await waitFor(() => {
      expect(screen.getByText("Saved via submit")).toBeTruthy();
    });
    expect(fetch).toHaveBeenNthCalledWith(2, "/aliases/alias-1", {
      method: "PATCH",
      body: JSON.stringify({ description: "Saved via submit" }),
    });
  });

  it("closes edit mode without calling PATCH when Cancel is clicked", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([makeAlias("shopping", "alias-1", "Keep me")]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("Keep me")).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit description for shopping" }),
    );
    const editInput = screen.getByLabelText(
      "Edit description",
    ) as HTMLInputElement;
    fireEvent.change(editInput, { target: { value: "Temporary edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByLabelText("Edit description")).toBeNull();
    expect(screen.getByText("Keep me")).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("switches the inline editor to another alias and clears any prior edit error", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse([
          makeAlias("first", "alias-1", "First desc"),
          makeAlias("second", "alias-2", "Second desc"),
        ]),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("First desc")).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit description for first" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByText("Failed to update description")).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit description for second" }),
    );

    const editInput = screen.getByLabelText(
      "Edit description",
    ) as HTMLInputElement;
    expect(editInput.value).toBe("Second desc");
    expect(screen.queryByText("Failed to update description")).toBeNull();
    expect(screen.getByText("First desc")).toBeTruthy();
  });

  it("keeps edit mode open with typed input and shows error when PATCH fails with empty 404 body", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse([makeAlias("shopping", "alias-1", "Original")]),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("Original")).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit description for shopping" }),
    );
    const editInput = screen.getByLabelText(
      "Edit description",
    ) as HTMLInputElement;
    fireEvent.change(editInput, { target: { value: "Pending value" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByText("Failed to update description")).toBeTruthy();
    });

    expect(
      (screen.getByLabelText("Edit description") as HTMLInputElement).value,
    ).toBe("Pending value");
  });

  it("keeps edit mode open with typed input and shows Network error when fetch rejects", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse([makeAlias("shopping", "alias-1", "Original")]),
      )
      .mockRejectedValueOnce(new Error("Connection lost"));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("Original")).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit description for shopping" }),
    );
    const editInput = screen.getByLabelText(
      "Edit description",
    ) as HTMLInputElement;
    fireEvent.change(editInput, { target: { value: "Offline edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByText("Network error")).toBeTruthy();
    });

    expect(
      (screen.getByLabelText("Edit description") as HTMLInputElement).value,
    ).toBe("Offline edit");
  });

  it("renders aggregated Emails Forwarded and Spam Blocked counts across aliases", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([
        makeAlias("first", "alias-1", null, {
          emails_forwarded: 12,
          spam_blocked: 3,
        }),
        makeAlias("second", "alias-2", null, {
          emails_forwarded: 5,
          spam_blocked: 4,
        }),
      ]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("17")).toBeTruthy();
    });

    expect(screen.getByText("Emails Forwarded")).toBeTruthy();
    expect(screen.getByText("7")).toBeTruthy();
    expect(screen.getByText("Spam Blocked")).toBeTruthy();
  });

  it("renders alias domain using user.emailDomain when provided", async () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: "user-1",
        username: "alice",
        email: "alice@example.com",
        emailDomain: "dev.cloakery.io",
      },
      isLoading: false,
      loadMyDetails: vi.fn(),
      logout: vi.fn(),
    });
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([makeAlias("shopping", "alias-1")]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("@alice.dev.cloakery.io")).toBeTruthy();
    });
  });

  it("falls back to cloakery.io when user.emailDomain is undefined", async () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: "user-1",
        username: "alice",
        email: "alice@example.com",
      },
      isLoading: false,
      loadMyDetails: vi.fn(),
      logout: vi.fn(),
    });
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([makeAlias("shopping", "alias-1")]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("@alice.cloakery.io")).toBeTruthy();
    });
  });
});
