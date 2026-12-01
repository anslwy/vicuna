// Image references of lazily loaded sessions (pure; node-tested). The fetch
// side lives in lazyImages.ts.

export const IMAGE_REF_PREFIX = "vicuna-img:";

export function isImageRef(s: unknown): s is string {
  return typeof s === "string" && s.startsWith(IMAGE_REF_PREFIX);
}

/** Images a model can use: references (not loaded here) are left out. */
export function modelImages(images: string[] | undefined): string[] | undefined {
  const real = images?.filter((s) => !isImageRef(s));
  return real?.length ? real : undefined;
}
