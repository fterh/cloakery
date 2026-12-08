import { describe, expect, it, vi } from "vitest";
import {
  generateUniqueAlias,
  hasAliasConflict,
  normalizeAliasInput,
} from "../aliases";

describe("normalizeAliasInput", () => {
  it("keeps lowercase input unchanged", () => {
    expect(normalizeAliasInput("shopping-deals")).toBe("shopping-deals");
  });

  it("converts uppercase and mixed-case input to lowercase", () => {
    expect(normalizeAliasInput("MyCustom-Alias")).toBe("mycustom-alias");
    expect(normalizeAliasInput("SHOPPING")).toBe("shopping");
  });
});

describe("generateUniqueAlias", () => {
  it("generates a 2-word lowercase slug by default", () => {
    const slug = generateUniqueAlias([]);

    expect(slug).not.toBeNull();
    expect(slug).toBe(slug?.toLowerCase());
    expect(slug?.split("-")).toHaveLength(2);
  });

  it("generates a lowercase slug when there are no existing aliases", () => {
    const generator = vi.fn(() => "Happy-Cat");

    expect(generateUniqueAlias([], 10, generator)).toBe("happy-cat");
    expect(generator).toHaveBeenCalledTimes(1);
  });

  it("retries when the generated slug collides with an existing alias", () => {
    const generator = vi
      .fn<() => string>()
      .mockReturnValueOnce("taken-slug")
      .mockReturnValueOnce("SHOPPING")
      .mockReturnValueOnce("fresh-slug");

    expect(generateUniqueAlias(["taken-slug", "shopping"], 10, generator)).toBe(
      "fresh-slug",
    );
    expect(generator).toHaveBeenCalledTimes(3);
  });

  it("returns null when all attempts collide", () => {
    const generator = vi.fn(() => "taken-slug");

    expect(generateUniqueAlias(["taken-slug"], 10, generator)).toBeNull();
    expect(generator).toHaveBeenCalledTimes(10);
  });
});

describe("hasAliasConflict", () => {
  it("returns true when alias matches an existing alias", () => {
    expect(hasAliasConflict("shopping", ["shopping", "work"])).toBe(true);
  });

  it("returns false when alias does not match any existing alias", () => {
    expect(hasAliasConflict("travel", ["shopping", "work"])).toBe(false);
  });

  it("matches case-insensitively", () => {
    expect(hasAliasConflict("SHOPPING", ["shopping"])).toBe(true);
    expect(hasAliasConflict("shopping", ["Shopping"])).toBe(true);
  });

  it("returns false for an empty string", () => {
    expect(hasAliasConflict("", ["shopping", ""])).toBe(false);
  });
});
