import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerCategoriesTool } from "./tools/categories.js";
import { registerFiltersTool } from "./tools/filters.js";
import { registerListingsTool } from "./tools/listings.js";
import { registerSearchTool } from "./tools/search.js";
import { registerShowTools } from "./tools/show.js";

export const SERVER_VERSION = "2.0.1";

export const INSTRUCTIONS =
  "Search and inspect listings on kupujemprodajem.com (KP), Serbia's largest classifieds site.\n" +
  "1. `search_kp` with 1 to 3 distinctive words. Read the total, the price statistics and the Groups line. If the item is " +
  "mixed with accessories, parts or services, search again with its `groupId`, `exclude` words or a price floor. For cars " +
  "and real estate use `attributes` (year, km, fuel, m², rooms) instead of putting specs in the query.\n" +
  "2. `get_kp_listings` (up to 10 ids per call) before you recommend anything: full description, specs and seller reputation.\n" +
  "3. `show_kp_listings` only to present your final pick or picks to the user, with your verdict and notes. Do not use it for " +
  "research and do not restate what it shows.\n" +
  "Prices are in EUR or RSD; compare with `priceEur`; price filters default to EUR. Wanted-to-buy ads are hidden unless you " +
  "set `adType`. A date marked \"renewed\" is the last renewal, not the first posting. Never invent listing ids, and link a " +
  "listing only with the `url` a tool returned: KP links built from an id (/oglas/<id>) do not work. If a listing comes back " +
  "as failed or unavailable, say so instead of describing it.";

export function createServer(): McpServer {
  const server = new McpServer({ name: "kp-mcp", version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  registerSearchTool(server);
  registerListingsTool(server);
  registerCategoriesTool(server);
  registerFiltersTool(server);
  registerShowTools(server);
  return server;
}
