import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { getFilterDefinitions } from "../kp/filters-service.js";
import { getLiveCategories } from "../kp/nextdata.js";
import { categoryIdForGroup, getCategory, validateScope } from "../taxonomy/categories.js";
import type { FilterDefinition } from "../types.js";
import { DATA_TOOL_ANNOTATIONS, dataResult, errorMessage, errorResult } from "./result.js";

export const FiltersInput = {
  groupId: z.number().int().positive().optional().describe("KP group id (for car models, the make's group)."),
  categoryId: z.number().int().positive().optional().describe("KP category id; give this or groupId."),
  attribute: z.string().trim().min(2).max(60).optional().describe("Return every option of this one attribute code."),
};

const FiltersSchema = z.object(FiltersInput);
export type FiltersArgs = z.infer<typeof FiltersSchema>;

export const FILTERS_DESCRIPTION =
  "List the attribute filters KP offers for a category or group (cars: model, year, fuel, km, power, body, gearbox; real " +
  "estate: location, rooms, area, floor, heating), with option labels. Use the codes as keys of `search_kp.attributes`. " +
  "Cars and real estate have filters; most other groups have none. For car models pass the make's `groupId`.";

const OPTIONS_SHOWN = 12;

type FilterForModel = FilterDefinition & { optionCount: number };

const KIND_LABEL: Record<FilterDefinition["kind"], string> = { select: "one option", multiselect: "one or more options", range: "range" };

function filterLine(f: FilterForModel): string {
  const parts = [`${f.code} (${f.label})`];
  if (f.kind === "range") parts.push(f.rangeUsesOptions ? "range {from, to}, snapped to KP's steps" : "range {from, to}, any number");
  else parts.push(KIND_LABEL[f.kind]);
  if (f.unit) parts.push("unit " + f.unit);
  if (f.optionCount > 0) {
    const more = f.optionCount > f.options.length ? `, ... (${f.optionCount})` : "";
    parts.push(f.options.map((o) => o.label).join(", ") + more);
  } else if (f.code === "carModel") {
    parts.push("options appear only with the make's groupId");
  }
  return parts.join(" | ");
}

export async function handleFilters(args: FiltersArgs): Promise<CallToolResult> {
  if (args.groupId === undefined && args.categoryId === undefined) return errorResult("Give groupId or categoryId.");
  const scope = validateScope(args.categoryId, args.groupId, getLiveCategories());
  if (!scope.ok) return errorResult(scope.message);

  const categoryId = args.categoryId ?? (args.groupId !== undefined ? categoryIdForGroup(args.groupId) : undefined);
  const category = categoryId !== undefined ? getCategory(categoryId) : undefined;
  const scopeLabel = args.groupId !== undefined
    ? `group ${category?.groups[args.groupId] ?? "?"} (${args.groupId})`
    : `category ${category?.name ?? "?"} (${categoryId})`;

  let defs: FilterDefinition[];
  try {
    defs = await getFilterDefinitions({ categoryId, groupId: args.groupId });
  } catch (err) {
    return errorResult("KP request failed: " + errorMessage(err));
  }

  if (args.attribute !== undefined) {
    const wanted = args.attribute.toLowerCase();
    const def = defs.find((d) => d.code.toLowerCase() === wanted);
    if (!def) {
      const codes = defs.map((d) => d.code).join(", ");
      return errorResult(defs.length > 0 ? `No attribute "${args.attribute}" in ${scopeLabel}; codes: ${codes}.` : `${scopeLabel} has no attribute filters.`);
    }
    const full: FilterForModel = { ...def, optionCount: def.options.length };
    const options = def.options.map((o) => o.label).join(", ");
    const text = [`Filter ${def.code} for ${scopeLabel}:`, filterLine({ ...full, options: [] }), `Options (${def.options.length}): ${options || "none"}`].join("\n");
    return dataResult(text, { scope: scopeLabel, filters: [full] });
  }

  if (defs.length === 0) {
    const text = `${scopeLabel} has no attribute filters; use keywords, price and condition.`;
    return dataResult(text, { scope: scopeLabel, filters: [] });
  }
  const filters: FilterForModel[] = defs.map((d) => ({ ...d, options: d.options.slice(0, OPTIONS_SHOWN), optionCount: d.options.length }));
  const text = [
    `Filters for ${scopeLabel} (${defs.length}), use as search_kp attributes:`,
    ...filters.map(filterLine),
    "Values: an option label or id, a list of them, or {from, to}. attribute returns every option of one code.",
  ].join("\n");
  return dataResult(text, { scope: scopeLabel, filters });
}

export function registerFiltersTool(server: McpServer): void {
  server.registerTool(
    "get_kp_filters",
    { title: "Get KP filters", description: FILTERS_DESCRIPTION, inputSchema: FiltersInput, annotations: DATA_TOOL_ANNOTATIONS },
    (args) => handleFilters(args),
  );
}
