import { vi } from "vitest";

export interface ImageAnswer { bytes: number; type?: string; status?: number; contentLength?: number | null; delayMs?: number }

/** Stub fetch for image requests; returns the list of requested URLs. */
export function stubImageFetch(answer: (url: string) => ImageAnswer, inits: RequestInit[] = []): string[] {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (init) inits.push(init);
    const a = answer(url);
    if (a.delayMs) await new Promise((r) => setTimeout(r, a.delayMs));
    const body = new Uint8Array(a.bytes).fill(7);
    const headers: Record<string, string> = { "content-type": a.type ?? "image/webp" };
    if (a.contentLength !== null) headers["content-length"] = String(a.contentLength ?? a.bytes);
    return new Response(body, { status: a.status ?? 200, headers });
  });
  return calls;
}

/** Realistic KP sizes: tmb-300x300 about 17 KB, big- about 88 KB. */
export function kpSizedImages(url: string): ImageAnswer {
  return { bytes: url.includes("/big-") ? 88_000 : 17_000 };
}
