// @vitest-environment node
import { it, expect } from "vitest";
import { createHash } from "./browser_crypto_shim";
async function reference(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
}
it("streams byte slices, multibyte text and SHA padding boundaries", async () => {
  const bytes = Uint8Array.from({ length: 128 * 1024 }, (_, i) => i % 253);
  for (const n of [0, 1, 55, 56, 63, 64, 65, 120, 128, bytes.length]) {
    const h = createHash("sha256");
    for (let i = 0; i < n; i += 17) h.update(bytes.subarray(i, Math.min(n, i + 17)));
    expect(h.digest("hex")).toBe(await reference(bytes.subarray(0, n)));
    expect(() => h.update("")).toThrow();
  }
  expect(createHash("sha256").update("π🌍").digest()).toBe(await reference(new TextEncoder().encode("π🌍")));
});
