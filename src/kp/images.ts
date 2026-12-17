export interface LoadedImages {
  images: Record<string, string>;
  deferred: string[];
  failed: string[];
}

export function isAllowedImageUrl(_url: string): boolean {
  throw new Error("not implemented");
}

export async function loadImages(_urls: string[], _opts: { budgetChars: number; deadlineMs: number }): Promise<LoadedImages> {
  throw new Error("not implemented");
}
