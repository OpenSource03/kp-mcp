import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const CONTACT_FIELDS = new Set([
  "phone", "ownerPhone", "ownerName", "website", "preparedWebsite", "video", "jobApplicationPhone", "jobApplicationEmail",
  "kpizlogUrl", "kpizlog_url", "prepared_website", "job_application_phone", "job_application_email",
]);

function contactValues(value: unknown, found: string[]): string[] {
  if (Array.isArray(value)) value.forEach((v) => contactValues(v, found));
  else if (typeof value === "object" && value !== null) {
    for (const [key, v] of Object.entries(value)) {
      if (CONTACT_FIELDS.has(key) && typeof v === "string" && v !== "") found.push(`${key}=${v}`);
      contactValues(v, found);
    }
  }
  return found;
}

describe("committed fixtures", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".json"));
  it.each(files)("%s carries no seller contact fields", (file) => {
    const parsed: unknown = JSON.parse(readFileSync(join(DIR, file), "utf8"));
    expect(contactValues(parsed, [])).toEqual([]);
  });
});
