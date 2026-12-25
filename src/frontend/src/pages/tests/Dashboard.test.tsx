// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { generateSlug } from "random-word-slugs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALIASES_CACHE_KEY, setCachedAliases } from "../../lib/cache";
import { EXPIRATION_TOOLTIP_TEXT } from "../../lib/expiration";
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
  expires_at?: string | null;
  created_at: string;
}

const makeAlias = (
  alias: string,
  id = `id-${alias}`,
  description: string | null = null,
  stats?: {
    emails_forwarded?: number;
    spam_blocked?: number;
    expires_at?: string | null;
  },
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
  ...(stats?.expires_at !== undefined && {
    expires_at: stats.expires_at,
  }),
  created_at: "2026-06-01T00:00:00.000Z",
});

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);

const stubClipboard = (clipboard: { writeText: unknown } | undefined) => {
  Object.defineProperty(navigator, "clipboard", {
    value: clipboard,
    configurable: true,
    writable: true,
  });
};

describe("Dashboard", () => {
  beforeEach(() => {
    localStorage.clear();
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
    vi.useRealTimers();
    if (originalClipboardDescriptor) {
      Object.defineProperty(
        navigator,
        "clipboard",
        originalClipboardDescriptor,
      );
    } else {
      Reflect.deleteProperty(navigator, "clipboard");
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    localStorage.clear();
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

    expect(aliasInput.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("alias-composer-group").className).toContain(
      "border-red-500",
    );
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
    expect(aliasInput.getAttribute("aria-invalid")).toBe("false");
    expect(screen.getByTestId("alias-composer-group").className).not.toContain(
      "border-red-500",
    );
    expect(createButton.disabled).toBe(false);

    fireEvent.change(aliasInput, { target: { value: "shopping" } });
    expect(createButton.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(aliasInput.value).toBe("fresh-slug");
    expect(screen.queryByText("This alias is already taken.")).toBeNull();
    expect(aliasInput.getAttribute("aria-invalid")).toBe("false");
    expect(screen.getByTestId("alias-composer-group").className).not.toContain(
      "border-red-500",
    );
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
        "Couldn't generate an unused name. Enter a custom alias or try again.",
      ),
    ).toBeTruthy();

    vi.mocked(generateSlug).mockReturnValue("recovered-slug");
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(aliasInput.value).toBe("recovered-slug");
    expect(
      screen.queryByText(
        "Couldn't generate an unused name. Enter a custom alias or try again.",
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
      screen.getByRole("button", { name: "Edit alias shopping" }),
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
        screen.getByRole("button", { name: "Edit alias shopping" }),
      ).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit alias shopping" }),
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
      screen.getByRole("button", { name: "Edit alias shopping" }),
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
      screen.getByRole("button", { name: "Edit alias shopping" }),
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
      screen.getByRole("button", { name: "Edit alias shopping" }),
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
      screen.getByRole("button", { name: "Edit alias shopping" }),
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

    fireEvent.click(screen.getByRole("button", { name: "Edit alias first" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        screen.getByText("Couldn't save changes. Please try again."),
      ).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit alias second" }));

    const editInput = screen.getByLabelText(
      "Edit description",
    ) as HTMLInputElement;
    expect(editInput.value).toBe("Second desc");
    expect(
      screen.queryByText("Couldn't save changes. Please try again."),
    ).toBeNull();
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
      screen.getByRole("button", { name: "Edit alias shopping" }),
    );
    const editInput = screen.getByLabelText(
      "Edit description",
    ) as HTMLInputElement;
    fireEvent.change(editInput, { target: { value: "Pending value" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        screen.getByText("Couldn't save changes. Please try again."),
      ).toBeTruthy();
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
      screen.getByRole("button", { name: "Edit alias shopping" }),
    );
    const editInput = screen.getByLabelText(
      "Edit description",
    ) as HTMLInputElement;
    fireEvent.change(editInput, { target: { value: "Offline edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Couldn't reach Cloakery. Check your connection and try again.",
        ),
      ).toBeTruthy();
    });

    expect(
      (screen.getByLabelText("Edit description") as HTMLInputElement).value,
    ).toBe("Offline edit");
  });

  it("renders aggregated active, forwarded, and blocked counts in the inline header summary", async () => {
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

    const stats = screen.getByLabelText("Statistics").textContent || "";
    expect(stats).toContain("2 active");
    expect(stats).toContain("17 forwarded");
    expect(stats).toContain("7 blocked");
  });

  it("displays the user's @username.emailDomain suffix inside the alias composer", async () => {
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
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse([]));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(
        (screen.getByPlaceholderText("Alias name") as HTMLInputElement).value,
      ).toBe("initial-slug");
    });

    expect(screen.getByTestId("alias-composer-group").textContent).toContain(
      "@alice.dev.cloakery.io",
    );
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
      expect(screen.getAllByText("@alice.dev.cloakery.io").length).toBe(2);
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
      expect(screen.getAllByText("@alice.cloakery.io").length).toBe(2);
    });
  });

  it("hydrates cached aliases and stats immediately while GET /aliases is pending, then updates UI and cache", async () => {
    const cached = [
      makeAlias("cached-one", "alias-1", "Cached desc", {
        emails_forwarded: 11,
        spam_blocked: 2,
      }),
    ];
    const fresh = [
      makeAlias("cached-one", "alias-1", "Cached desc", {
        emails_forwarded: 15,
        spam_blocked: 4,
      }),
      makeAlias("fresh-two", "alias-2", "New alias", {
        emails_forwarded: 3,
        spam_blocked: 1,
      }),
    ];
    setCachedAliases(cached);
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    let resolveFetch!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    render(<Dashboard />);

    expect(screen.queryByText("Loading...")).toBeNull();
    expect(screen.getByText("cached-one")).toBeTruthy();
    expect(screen.getByText("11")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.getByText("1")).toBeTruthy();

    await act(async () => {
      resolveFetch(jsonResponse(fresh));
    });

    await waitFor(() => {
      expect(screen.getByText("fresh-two")).toBeTruthy();
    });
    expect(screen.getByText("18")).toBeTruthy();
    expect(screen.getByText("5")).toBeTruthy();
    expect(
      JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
    ).toEqual(fresh);
  });

  it("shows Loading... on cold start and persists fetched aliases to localStorage", async () => {
    const fresh = [
      makeAlias("first", "alias-1", "Work", {
        emails_forwarded: 6,
        spam_blocked: 1,
      }),
    ];
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    let resolveFetch!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    render(<Dashboard />);

    expect(screen.getByText("Loading...")).toBeTruthy();

    await act(async () => {
      resolveFetch(jsonResponse(fresh));
    });

    await waitFor(() => {
      expect(screen.getByText("first")).toBeTruthy();
    });
    expect(screen.queryByText("Loading...")).toBeNull();
    expect(
      JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
    ).toEqual(fresh);
  });

  it("syncs localStorage cache after create, toggle, edit description, and delete", async () => {
    const initial = [makeAlias("shopping", "alias-1", "Old desc")];
    const afterCreate = [...initial, makeAlias("travel", "alias-2", "Flights")];
    const afterToggle = [{ ...initial[0], is_active: false }, afterCreate[1]];
    const afterEdit = [
      { ...afterToggle[0], description: "Updated desc" },
      afterCreate[1],
    ];
    const afterDelete = [afterCreate[1]];

    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(initial))
      .mockResolvedValueOnce(jsonResponse({ id: "alias-2" }, 201))
      .mockResolvedValueOnce(jsonResponse(afterCreate))
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(jsonResponse(afterToggle))
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(jsonResponse(afterEdit))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(jsonResponse(afterDelete));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("shopping")).toBeTruthy();
    });
    expect(
      JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
    ).toEqual(initial);

    // Create
    fireEvent.change(screen.getByPlaceholderText("Alias name"), {
      target: { value: "travel" },
    });
    fireEvent.change(screen.getByPlaceholderText("Description (optional)"), {
      target: { value: "Flights" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => {
      expect(screen.getByText("travel")).toBeTruthy();
    });
    expect(
      JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
    ).toEqual(afterCreate);

    // Toggle first alias
    const shoppingToggle = screen.getByRole("switch", {
      name: "Toggle shopping",
    }) as HTMLButtonElement;
    fireEvent.click(shoppingToggle);
    await waitFor(() => {
      expect(
        JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
      ).toEqual(afterToggle);
    });

    // Edit description
    fireEvent.click(
      screen.getByRole("button", { name: "Edit alias shopping" }),
    );
    fireEvent.change(screen.getByLabelText("Edit description"), {
      target: { value: "Updated desc" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText("Updated desc")).toBeTruthy();
    });
    expect(
      JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
    ).toEqual(afterEdit);

    // Delete first alias
    const deleteButtons = screen.getAllByTitle("Delete alias");
    fireEvent.click(deleteButtons[0] as HTMLButtonElement);
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm delete shopping" }),
    );
    await waitFor(() => {
      expect(screen.queryByText("shopping")).toBeNull();
    });
    expect(
      JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
    ).toEqual(afterDelete);
  });

  it("renders No aliases yet. immediately for empty cached array [] while re-fetching", async () => {
    setCachedAliases([]);
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    let resolveFetch!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    render(<Dashboard />);

    expect(screen.queryByText("Loading...")).toBeNull();
    expect(screen.getByText("No aliases yet.")).toBeTruthy();

    const serverAliases = [makeAlias("from-server", "alias-1")];
    await act(async () => {
      resolveFetch(jsonResponse(serverAliases));
    });

    await waitFor(() => {
      expect(screen.getByText("from-server")).toBeTruthy();
    });
    expect(
      JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
    ).toEqual(serverAliases);
  });

  it("replaces cached rows and resets stats when server returns empty array []", async () => {
    setCachedAliases([
      makeAlias("old-alias", "alias-1", null, {
        emails_forwarded: 9,
        spam_blocked: 3,
      }),
    ]);
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse([]));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    expect(screen.getByText("old-alias")).toBeTruthy();
    expect(screen.getByText("9")).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByText("No aliases yet.")).toBeTruthy();
    });
    expect(screen.queryByText("old-alias")).toBeNull();
    expect(screen.getAllByText("0").length).toBe(3);
    expect(
      JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
    ).toEqual([]);
  });

  it("defaults omitted optional stats in cached aliases to 0 and updates from server", async () => {
    setCachedAliases([makeAlias("minimal", "alias-1", null)]);
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    let resolveFetch!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    render(<Dashboard />);

    expect(screen.getByText("minimal")).toBeTruthy();
    expect(screen.getByText("1")).toBeTruthy();
    expect(screen.getAllByText("0").length).toBe(2);

    const updated = [
      makeAlias("minimal", "alias-1", null, {
        emails_forwarded: 8,
        spam_blocked: 2,
      }),
    ];
    await act(async () => {
      resolveFetch(jsonResponse(updated));
    });

    await waitFor(() => {
      expect(screen.getByText("8")).toBeTruthy();
    });
    expect(screen.getByText("2")).toBeTruthy();
  });

  it("clears corrupted alias cache on mount, shows Loading..., and repopulates from server", async () => {
    localStorage.setItem(ALIASES_CACHE_KEY, "{broken-json");
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    let resolveFetch!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    render(<Dashboard />);

    expect(localStorage.getItem(ALIASES_CACHE_KEY)).toBeNull();
    expect(screen.getByText("Loading...")).toBeTruthy();

    const fresh = [makeAlias("recovered", "alias-1")];
    await act(async () => {
      resolveFetch(jsonResponse(fresh));
    });

    await waitFor(() => {
      expect(screen.getByText("recovered")).toBeTruthy();
    });
    expect(
      JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
    ).toEqual(fresh);
  });

  it("retains cached aliases and stats when GET /aliases returns 500 or rejects", async () => {
    const cached = [
      makeAlias("persisted", "alias-1", "Keep showing", {
        emails_forwarded: 14,
        spam_blocked: 5,
      }),
    ];
    setCachedAliases(cached);
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    // Case 1: HTTP 500
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 500 }));
    render(<Dashboard />);

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith("/aliases");
    });
    expect(screen.getByText("persisted")).toBeTruthy();
    expect(screen.getByText("14")).toBeTruthy();
    expect(screen.getByText("5")).toBeTruthy();
    expect(
      JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
    ).toEqual(cached);

    cleanup();
    vi.clearAllMocks();

    // Case 2: Network rejection
    vi.mocked(fetch).mockRejectedValueOnce(new Error("Offline"));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");
    render(<Dashboard />);

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith("/aliases");
    });
    expect(screen.getByText("persisted")).toBeTruthy();
    expect(screen.getByText("14")).toBeTruthy();
    expect(
      JSON.parse(localStorage.getItem(ALIASES_CACHE_KEY) || "null"),
    ).toEqual(cached);
  });

  it("renders aliases from server even when localStorage throws", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([makeAlias("resilient", "alias-1")]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("resilient")).toBeTruthy();
    });
  });

  it("copies full email address with default domain, shows Copied state, and resets after timeout", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard({ writeText });
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([makeAlias("shopping", "alias-1")]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("shopping")).toBeTruthy();
    });

    vi.useFakeTimers();
    try {
      const copyButton = screen.getByRole("button", {
        name: "Copy shopping@alice.cloakery.io",
      });
      await act(async () => {
        fireEvent.click(copyButton);
        await Promise.resolve();
      });

      expect(writeText).toHaveBeenCalledWith("shopping@alice.cloakery.io");
      expect(screen.getByText("Copied")).toBeTruthy();

      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(screen.queryByText("Copied")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("copies full email address using custom user.emailDomain when provided", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard({ writeText });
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
      expect(screen.getByText("shopping")).toBeTruthy();
    });

    const copyButton = screen.getByRole("button", {
      name: "Copy shopping@alice.dev.cloakery.io",
    });
    await act(async () => {
      fireEvent.click(copyButton);
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith("shopping@alice.dev.cloakery.io");
    expect(screen.getByText("Copied")).toBeTruthy();
  });

  it("shows copy error message and omits Copied state when navigator.clipboard.writeText rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Permission denied"));
    stubClipboard({ writeText });
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([makeAlias("shopping", "alias-1")]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("shopping")).toBeTruthy();
    });

    const copyButton = screen.getByRole("button", {
      name: "Copy shopping@alice.cloakery.io",
    });
    await act(async () => {
      fireEvent.click(copyButton);
      await Promise.resolve();
    });

    expect(screen.queryByText("Copied")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(
      "Failed to copy email address",
    );
  });

  it("handles missing navigator.clipboard gracefully without crashing and shows error message", async () => {
    stubClipboard(undefined);
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([makeAlias("shopping", "alias-1")]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("shopping")).toBeTruthy();
    });

    const copyButton = screen.getByRole("button", {
      name: "Copy shopping@alice.cloakery.io",
    });
    await act(async () => {
      fireEvent.click(copyButton);
      await Promise.resolve();
    });

    expect(screen.queryByText("Copied")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(
      "Clipboard is unavailable",
    );
  });

  it("keeps expiration collapsed under Advanced by default and reveals date, timezone, and 23:59 tooltip when expanded", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse([]));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("No aliases yet.")).toBeTruthy();
    });

    const toggle = screen.getByRole("button", { name: /Advanced/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByLabelText("Expiration date")).toBeNull();

    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Expiration date")).toBeTruthy();
    expect(screen.getByLabelText("Expiration timezone")).toBeTruthy();
    expect(screen.getByRole("tooltip").textContent).toBe(
      EXPIRATION_TOOLTIP_TEXT,
    );
  });

  it("sends expiresAt: null by default and sends converted 23:59 UTC ISO for selected non-local timezone", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ id: "a1" }, 201))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ id: "a2" }, 201))
      .mockResolvedValueOnce(
        jsonResponse([
          makeAlias("nyc-promo", "a2", null, {
            expires_at: "2026-12-21T04:59:00.000Z",
          }),
        ]),
      );
    vi.mocked(generateSlug)
      .mockReturnValueOnce("first-slug")
      .mockReturnValueOnce("second-slug")
      .mockReturnValueOnce("third-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(
        (screen.getByPlaceholderText("Alias name") as HTMLInputElement).value,
      ).toBe("first-slug");
    });

    // 1. Default creation without expiration sends expiresAt: null
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => {
      expect(fetch).toHaveBeenNthCalledWith(2, "/aliases", {
        method: "POST",
        body: JSON.stringify({
          alias: "first-slug",
          description: "",
          expiresAt: null,
        }),
      });
    });

    // 2. Expand Advanced, pick date + America/New_York -> 23:59 EST = next day 04:59 UTC
    fireEvent.click(screen.getByRole("button", { name: /Advanced/ }));
    const dateInput = screen.getByLabelText(
      "Expiration date",
    ) as HTMLInputElement;
    const tzSelect = screen.getByLabelText(
      "Expiration timezone",
    ) as HTMLSelectElement;

    fireEvent.change(tzSelect, { target: { value: "America/New_York" } });
    fireEvent.change(dateInput, { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByPlaceholderText("Alias name"), {
      target: { value: "nyc-promo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(fetch).toHaveBeenNthCalledWith(4, "/aliases", {
        method: "POST",
        body: JSON.stringify({
          alias: "nyc-promo",
          description: "",
          expiresAt: "2026-12-21T04:59:00.000Z",
        }),
      });
    });

    await waitFor(() => {
      expect(screen.getByText("nyc-promo")).toBeTruthy();
      expect(dateInput.value).toBe("");
      const expiryLabel = screen.getByTitle("UTC: 2026-12-21T04:59:00.000Z");
      expect(expiryLabel.textContent).toMatch(/^Expires /);
    });
  });

  it("rejects past expiration dates in both New Alias composer and Inline Edit without calling fetch", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([makeAlias("shopping", "alias-1", "Online stores")]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("shopping")).toBeTruthy();
    });

    // Composer past date
    fireEvent.click(screen.getByRole("button", { name: /Advanced/ }));
    fireEvent.change(screen.getByLabelText("Expiration timezone"), {
      target: { value: "UTC" },
    });
    fireEvent.change(screen.getByLabelText("Expiration date"), {
      target: { value: "2026-12-12" },
    });
    expect(
      screen.getByText("Expiration date must be in the future"),
    ).toBeTruthy();
    const createBtn = screen.getByRole("button", {
      name: "Create",
    }) as HTMLButtonElement;
    expect(createBtn.disabled).toBe(true);
    fireEvent.submit(createBtn.closest("form") as HTMLFormElement);
    expect(fetch).toHaveBeenCalledTimes(1);

    // Inline Edit past date
    fireEvent.click(
      screen.getByRole("button", { name: "Edit alias shopping" }),
    );
    fireEvent.change(screen.getByLabelText("Edit expiration timezone"), {
      target: { value: "UTC" },
    });
    fireEvent.change(screen.getByLabelText("Edit expiration date"), {
      target: { value: "2026-12-12" },
    });
    const saveBtn = screen.getByRole("button", {
      name: "Save",
    }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    fireEvent.submit(saveBtn.closest("form") as HTMLFormElement);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("supports setting, changing, and clearing expiration in Inline Edit via PATCH", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-13T06:00:00.000Z"));
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse([makeAlias("shopping", "alias-1", "Online stores")]),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(
        jsonResponse([
          makeAlias("shopping", "alias-1", "Online stores", {
            expires_at: "2026-12-20T23:59:00.000Z",
          }),
        ]),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(
        jsonResponse([
          makeAlias("shopping", "alias-1", "Online stores", {
            expires_at: null,
          }),
        ]),
      );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("shopping")).toBeTruthy();
    });

    // 1. Set expiration
    fireEvent.click(
      screen.getByRole("button", { name: "Edit alias shopping" }),
    );
    fireEvent.change(screen.getByLabelText("Edit expiration timezone"), {
      target: { value: "UTC" },
    });
    fireEvent.change(screen.getByLabelText("Edit expiration date"), {
      target: { value: "2026-12-20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(fetch).toHaveBeenNthCalledWith(2, "/aliases/alias-1", {
        method: "PATCH",
        body: JSON.stringify({
          description: "Online stores",
          expiresAt: "2026-12-20T23:59:00.000Z",
        }),
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/Expires /)).toBeTruthy();
    });

    // 2. Clear expiration
    fireEvent.click(
      screen.getByRole("button", { name: "Edit alias shopping" }),
    );
    const editForm = screen
      .getByLabelText("Edit expiration date")
      .closest("form") as HTMLFormElement;
    const clearBtn = Array.from(editForm.querySelectorAll("button")).find(
      (btn) => btn.textContent === "Clear",
    ) as HTMLButtonElement;
    expect(clearBtn).toBeTruthy();
    fireEvent.click(clearBtn);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(fetch).toHaveBeenNthCalledWith(4, "/aliases/alias-1", {
        method: "PATCH",
        body: JSON.stringify({
          description: "Online stores",
          expiresAt: null,
        }),
      });
    });

    await waitFor(() => {
      expect(screen.queryByText(/Expires /)).toBeNull();
    });
  });

  it("optimistically hides expired cached aliases immediately from list, stats, and conflict checks", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-13T10:00:00.000Z"));
    setCachedAliases([
      makeAlias("expired-one", "a-exp", "Old", {
        emails_forwarded: 9,
        spam_blocked: 4,
        expires_at: "2026-12-13T09:59:59.000Z",
      }),
      makeAlias("active-one", "a-act", "Current", {
        emails_forwarded: 2,
        spam_blocked: 1,
        expires_at: "2026-12-13T12:00:00.000Z",
      }),
    ]);

    // Keep GET /aliases pending
    vi.mocked(fetch).mockImplementation(() => new Promise(() => {}));

    render(<Dashboard />);

    expect(screen.queryByText("expired-one")).toBeNull();
    expect(screen.getByText("active-one")).toBeTruthy();

    const stats = screen.getByLabelText("Statistics").textContent || "";
    expect(stats).toContain("1 active");
    expect(stats).toContain("2 forwarded");
    expect(stats).toContain("1 blocked");

    fireEvent.change(screen.getByPlaceholderText("Alias name"), {
      target: { value: "expired-one" },
    });
    expect(screen.queryByText("This alias is already taken.")).toBeNull();
  });

  it("optimistically hides an alias when its expiration timer fires and closes open inline edit", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T10:00:00.000Z"));
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([
        makeAlias("short-lived", "a-soon", "Flash sale", {
          emails_forwarded: 3,
          spam_blocked: 1,
          expires_at: "2026-12-13T10:00:05.000Z",
        }),
        makeAlias("permanent", "a-perm", "Keep forever", {
          emails_forwarded: 4,
          spam_blocked: 0,
          expires_at: null,
        }),
      ]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("short-lived")).toBeTruthy();
    expect(screen.getByText("permanent")).toBeTruthy();

    // Open inline edit on the soon-to-expire alias
    fireEvent.click(
      screen.getByRole("button", { name: "Edit alias short-lived" }),
    );
    expect(screen.getByLabelText("Edit description")).toBeTruthy();

    // Advance past expiration
    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });

    expect(screen.queryByText("short-lived")).toBeNull();
    expect(screen.queryByLabelText("Edit description")).toBeNull();
    expect(screen.getByText("permanent")).toBeTruthy();

    const stats = screen.getByLabelText("Statistics").textContent || "";
    expect(stats).toContain("1 active");
    expect(stats).toContain("4 forwarded");
    expect(stats).toContain("0 blocked");
  });

  it("refreshes optimistic expiration filtering on visibilitychange when returning to a tab", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-13T10:00:00.000Z"));
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([
        makeAlias("tab-expired", "a-tab", null, {
          expires_at: "2026-12-13T11:00:00.000Z",
        }),
      ]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("tab-expired")).toBeTruthy();
    });

    // Jump system clock directly without firing setTimeout, then simulate tab becoming visible
    vi.setSystemTime(new Date("2026-12-13T11:05:00.000Z"));
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(screen.queryByText("tab-expired")).toBeNull();
    expect(screen.getByText("No aliases yet.")).toBeTruthy();
  });

  it("shows a visible inline error alert when toggling an alias fails and clears it on retry", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse([makeAlias("shopping", "alias-1")]))
      .mockResolvedValueOnce(
        jsonResponse({ error: "Alias is unavailable" }, 500),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(
        jsonResponse([
          { ...makeAlias("shopping", "alias-1"), is_active: false },
        ]),
      );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("shopping")).toBeTruthy();
    });

    const toggle = screen.getByRole("switch", {
      name: "Toggle shopping",
    }) as HTMLButtonElement;
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(
        "Alias is unavailable",
      );
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("shows a visible inline error alert when deleting an alias fails", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse([makeAlias("shopping", "alias-1")]))
      .mockRejectedValueOnce(new Error("Offline"));
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("shopping")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Delete shopping" }));
    const confirmDeleteBtn = screen.getByRole("button", {
      name: "Confirm delete shopping",
    });
    expect(confirmDeleteBtn.textContent).toBe("Delete");
    fireEvent.click(confirmDeleteBtn);

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe(
        "Couldn't reach Cloakery. Check your connection and try again.",
      );
    });
    expect(screen.getByText("shopping")).toBeTruthy();
  });

  it("uses 16px base font size on mobile for all form inputs and selects to prevent auto-zoom", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([makeAlias("shopping", "alias-1", "Online stores")]),
    );
    vi.mocked(generateSlug).mockReturnValue("initial-slug");

    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText("shopping")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Edit alias shopping" }),
    );

    const descriptionInputs = screen.getAllByPlaceholderText(
      "Description (optional)",
    );
    expect(descriptionInputs).toHaveLength(2);

    const controls = [
      screen.getByPlaceholderText("Alias name"),
      ...descriptionInputs,
      screen.getByLabelText("Expiration date"),
      screen.getByLabelText("Expiration timezone"),
      screen.getByLabelText("Edit description"),
      screen.getByLabelText("Edit expiration date"),
      screen.getByLabelText("Edit expiration timezone"),
    ];

    for (const control of controls) {
      expect(control.className).toContain("text-base");
    }
  });
});
