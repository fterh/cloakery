import { generateSlug } from "random-word-slugs";

export const normalizeAliasInput = (value: string): string => {
  return value.toLowerCase();
};

export const generateUniqueAlias = (
  existingAliases: string[],
  maxAttempts = 10,
  generator: () => string = () => generateSlug(2),
): string | null => {
  const existingSet = new Set(existingAliases.map((a) => a.toLowerCase()));

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const slug = generator().toLowerCase();
    if (!existingSet.has(slug)) {
      return slug;
    }
  }

  return null;
};
