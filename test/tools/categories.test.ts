import { beforeEach, describe, expect, it, vi } from "vitest";

import { getKeywordFacets } from "../../src/kp/search-service.js";
import { searchTaxonomy } from "../../src/taxonomy/categories.js";
import { CATEGORIES_DESCRIPTION, handleCategories } from "../../src/tools/categories.js";

vi.mock("../../src/kp/search-service.js", () => ({ searchListings: vi.fn(), getKeywordFacets: vi.fn() }));
vi.mock("../../src/taxonomy/categories.js", async () => (await import("./mocks.js")).taxonomyMock);

const facets = vi.mocked(getKeywordFacets);
const taxonomy = vi.mocked(searchTaxonomy);

function text(r: Awaited<ReturnType<typeof handleCategories>>): string {
  const first = r.content[0];
  return first?.type === "text" ? first.text : "";
}

beforeEach(() => vi.clearAllMocks());

describe("list_kp_categories", () => {
  it("lists all categories without arguments", async () => {
    const r = await handleCategories({});
    expect(text(r)).toContain("KP categories (4)");
    expect(text(r)).toContain("2919 Automobili (Cars) 1");
    expect(r.structuredContent?.categories).toHaveLength(4);
  });

  it("answers search and categoryId in separate sections without scores", async () => {
    taxonomy.mockReturnValue([{ categoryId: 10, categoryName: "Kompjuteri | Desktop", groupId: 102, groupName: "Grafičke kartice", en: "Graphics cards", score: 100 }]);
    const r = await handleCategories({ search: "gpu", categoryId: 10 });
    expect(taxonomy).toHaveBeenCalledWith("gpu", 12);
    expect(text(r)).toContain("Category 10 Kompjuteri | Desktop (Desktop computers), 2 groups (groupId name):\n102 Grafičke kartice\n767 Kuleri");
    expect(text(r)).toContain('Matches for "gpu":\ngroupId 102 Grafičke kartice (Graphics cards) in category 10 Kompjuteri | Desktop');
    expect(JSON.stringify(r.structuredContent)).not.toContain("score");
  });

  it("returns live keyword groups", async () => {
    facets.mockResolvedValue([{ categoryId: 10, categoryName: "Kompjuteri | Desktop", groupId: 102, groupName: "Grafičke kartice", adCount: 1031 }]);
    const r = await handleCategories({ keywords: "rtx 3090" });
    expect(text(r)).toContain("groupId 102 Grafičke kartice: 1.031 ads (category 10 Kompjuteri | Desktop)");
  });

  it("names the replacement for a retired category", async () => {
    const r = await handleCategories({ categoryId: 2013 });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("cars are 2919");
  });

  it("keeps the description under 1.200 characters", () => {
    expect(CATEGORIES_DESCRIPTION.length).toBeLessThan(1200);
  });
});
