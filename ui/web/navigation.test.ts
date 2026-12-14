import { afterEach, it, expect, vi } from "vitest";
import { mountWebHostApp, type WebHostAppHandle } from "./controller";
import { attach, sibling, single, uploaded } from "./workspace";

let web: WebHostAppHandle;
const files = [
  ["guide.md", "# Guide\n\n[Child](sub/child.md) [Missing](missing.md) [Blocked](../bad.md) [Heading](#guide)"],
  ["sub/child.md", "# Child\n\n[Guide](../guide.md)"],
  ["else/child.md", "Wrong file"],
].map(([path, source]) => ({
  webkitRelativePath: "docs/" + path,
  name: path.split("/").at(-1)!,
  size: source.length,
  text: async () => source,
}));
function mount() {
  document.body.innerHTML = '<div id="web"></div>';
  const promptDirty = vi.fn(async () => "cancel" as "discard" | "save" | "cancel");
  web = mountWebHostApp(document.body.firstElementChild as HTMLElement, { promptDirty });
  return promptDirty;
}
const action = (name: string) => document.querySelector<HTMLButtonElement>('[data-action="' + name + '"]')!;
const link = (i = 0) => document.querySelector<HTMLElement>('[data-link-id="' + i + '"]')!.click();
const title = () => document.querySelector("[data-role=doc-title]")!.textContent;
afterEach(() => {
  web?.destroy();
  vi.restoreAllMocks();
});
it("one tab shell, folder-relative identity, browser history untouched, failure and cancelled draft retain Forward", async () => {
  const prompt = mount(),
    initial = history.length;
  const reader = document.querySelector(".shell");
  expect(await web.openFolder(files, "guide.md")).toBe(true);
  expect(document.querySelectorAll(".toolbar")).toHaveLength(1);
  expect(document.querySelector("[data-action=pin-toggle],[data-group=width],.web-host-bar")).toBeNull();
  expect(action("back").disabled && action("forward").disabled).toBe(true);
  link();
  await vi.waitFor(() => expect(title()).toBe("child.md"));
  expect(reader).toBe(document.querySelector(".shell"));
  expect(reader?.textContent).not.toContain("Wrong file");
  expect(await web.goBack()).toBe(true);
  expect(title()).toBe("guide.md");
  link(1);
  await vi.waitFor(() => expect(action("forward").disabled).toBe(false));
  expect(title()).toBe("guide.md");
  link(2);
  await vi.waitFor(() => expect(action("forward").disabled).toBe(false));
  link(3);
  expect(action("forward").disabled).toBe(false);
  document.querySelector(".md-block")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await vi.waitFor(() => expect(document.querySelector("textarea")).not.toBeNull());
  document.querySelector("textarea")!.value = "Draft";
  expect(await web.goForward()).toBe(false);
  expect(document.querySelector("textarea")!.value).toBe("Draft");
  prompt.mockResolvedValue("discard");
  link(1);
  await vi.waitFor(() => expect(action("forward").disabled).toBe(false));
  expect(document.querySelector("textarea")!.value).toBe("Draft");
  expect(await web.goForward()).toBe(true);
  expect(title()).toBe("child.md");
  expect(history.length).toBe(initial);
  expect(await web.openFile(files[0])).toBe(true);
  link();
  await vi.waitFor(() => expect(document.querySelector("[role=status]")?.textContent).toMatch(/Open folder/));
  expect(action("back").disabled).toBe(true);
});
it("rejects duplicate normalized upload paths and resolves handle children without creating files", async () => {
  expect(() => uploaded([files[0], files[0]])).toThrow(/Ambiguous/);
  const handle = { name: "guide.md", getFile: async () => files[0], isSameEntry: async () => true };
  const ref = single(handle);
  const dir = {
    resolve: async () => ["guide.md"],
    getDirectoryHandle: vi.fn(async () => dir),
    getFileHandle: vi.fn(async () => handle),
  };
  await attach(dir, ref);
  await sibling(ref, "sub/child.md", []);
  expect(dir.getDirectoryHandle).toHaveBeenCalledWith("sub", { create: false });
  expect(dir.getFileHandle).toHaveBeenCalledWith("child.md", { create: false });
  await expect(sibling(ref, "../bad.md", [])).rejects.toThrow(/Outside/);
});
