import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { fmtNum } from "../format/listing-text.js";
import { getKeywordFacets } from "../kp/search-service.js";
import { getLiveCategories } from "../kp/nextdata.js";
import { getCategory, listCategories, searchTaxonomy, validateScope, type TaxonomySearchHit } from "../taxonomy/categories.js";
import type { CategoryEntry, GroupFacet } from "../types.js";
import { DATA_TOOL_ANNOTATIONS, dataResult, errorMessage, errorResult } from "./result.js";

export const CategoriesInput = {
  search: z.string().trim().min(2).max(60).optional().describe("Category or group name in Serbian or English."),
  keywords: z.string().trim().min(1).max(120).optional().describe("Live: the groups that ads matching these keywords fall into."),
  categoryId: z.number().int().positive().optional().describe("List this category's groups."),
};

const CategoriesSchema = z.object(CategoriesInput);
export type CategoriesArgs = z.infer<typeof CategoriesSchema>;

export const CATEGORIES_DESCRIPTION =
  "Look up KP category and group ids. `search` matches Serbian or English names and common synonyms (graphics card, fridge, " +
  "apartment, volkswagen). `keywords` returns the live groups that ads matching those keywords fall into, with counts. " +
  "`categoryId` lists that category's groups. No arguments lists all categories. You rarely need this before `search_kp`, " +
  "whose results already report groups.";

const SEARCH_LIMIT = 12;

type Match = Omit<TaxonomySearchHit, "score">;
interface CategoriesOutput {
  matches?: Match[];
  keywordGroups?: { keywords: string; groups: GroupFacet[] };
  category?: { id: number; name: string; en: string; groups: { id: number; name: string }[] };
  categories?: { id: number; name: string; en: string; groupCount: number }[];
}

function groupsOf(c: CategoryEntry): { id: number; name: string }[] {
  return Object.entries(c.groups).map(([id, name]) => ({ id: Number(id), name }));
}

function matchLine(m: Match): string {
  const line = m.groupId !== undefined
    ? `groupId ${m.groupId} ${m.groupName ?? ""} (${m.en}) in category ${m.categoryId} ${m.categoryName}`
    : `categoryId ${m.categoryId} ${m.categoryName} (${m.en})`;
  if (!m.moreCategories) return line;
  const ids = m.moreGroupIds && m.moreGroupIds.length > 0 ? ` (groupIds ${m.moreGroupIds.join(", ")})` : "";
  return `${line} +${m.moreCategories} more categories${ids}`;
}

export async function handleCategories(args: CategoriesArgs): Promise<CallToolResult> {
  const out: CategoriesOutput = {};
  const sections: string[] = [];

  if (args.categoryId !== undefined) {
    const scope = validateScope(args.categoryId, undefined, getLiveCategories());
    const c = getCategory(args.categoryId);
    if (!scope.ok || !c) return errorResult(scope.ok ? `categoryId ${args.categoryId} does not exist.` : scope.message);
    const groups = groupsOf(c);
    out.category = { id: c.id, name: c.name, en: c.en, groups };
    sections.push([`Category ${c.id} ${c.name} (${c.en}), ${groups.length} groups (groupId name):`, ...groups.map((g) => `${g.id} ${g.name}`)].join("\n"));
  }

  if (args.search !== undefined) {
    const matches: Match[] = searchTaxonomy(args.search, SEARCH_LIMIT).map(({ score: _score, ...m }) => m);
    out.matches = matches;
    sections.push(matches.length > 0
      ? [`Matches for "${args.search}":`, ...matches.map(matchLine)].join("\n")
      : `No category or group matches "${args.search}". Try another word, or keywords for a live lookup.`);
  }

  if (args.keywords !== undefined) {
    let groups: GroupFacet[];
    try {
      groups = await getKeywordFacets(args.keywords);
    } catch (err) {
      return errorResult("KP request failed: " + errorMessage(err));
    }
    out.keywordGroups = { keywords: args.keywords, groups };
    sections.push(groups.length > 0
      ? [`Groups for "${args.keywords}" (live, all ads, largest first):`,
        ...groups.map((g) => `groupId ${g.groupId} ${g.groupName}: ${fmtNum(g.adCount)} ads (category ${g.categoryId} ${g.categoryName})`)].join("\n")
      : `KP reports no groups for "${args.keywords}" (no ads match).`);
  }

  if (sections.length === 0) {
    const all = listCategories().map((c) => ({ id: c.id, name: c.name, en: c.en, groupCount: Object.keys(c.groups).length }));
    out.categories = all;
    sections.push([`KP categories (${all.length}), categoryId name (English) groups:`, ...all.map((c) => `${c.id} ${c.name} (${c.en}) ${c.groupCount}`)].join("\n"));
  }
  return dataResult(sections.join("\n\n"), out);
}

export function registerCategoriesTool(server: McpServer): void {
  server.registerTool(
    "list_kp_categories",
    { title: "List KP categories", description: CATEGORIES_DESCRIPTION, inputSchema: CategoriesInput, annotations: DATA_TOOL_ANNOTATIONS },
    (args) => handleCategories(args),
  );
}
