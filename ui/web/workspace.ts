import type { BrowserFileLike, FileSystemFileHandleLike } from "@fastmd/web-host";
import { classifyLink, resolveSibling } from "@fastmd/diagram-port/navigation";

export type Source = BrowserFileLike | FileSystemFileHandleLike;
export interface Directory {
  resolve(file: FileSystemFileHandleLike): Promise<string[] | null>;
  getDirectoryHandle(name: string, options: { create: false }): Promise<Directory>;
  getFileHandle(name: string, options: { create: false }): Promise<FileSystemFileHandleLike>;
}
export type Upload = BrowserFileLike & { webkitRelativePath: string };
type Grant = { id: string; dir?: Directory; files?: Map<string, Upload> };
type Ref = { source: Source; path: string[]; grant?: Grant; id: string };
export function single(source: Source): Ref {
  return { source, path: [source.name], id: crypto.randomUUID() };
}
const normalize = (path: string[]) => path.map((p) => p.normalize()).join("/");
export function uploaded(files: Upload[], preferred?: string): Ref {
  const indexed = new Map<string, Upload>();
  let folder: string | undefined;
  for (const file of files) {
    const [base, ...parts] = file.webkitRelativePath.split("/");
    if (
      !base ||
      !parts.length ||
      parts.some((p) => !p || p === "." || p === ".." || p.includes("\\")) ||
      (folder !== undefined && base !== folder)
    )
      throw Error("Select a single folder.");
    folder = base;
    if (!/\.md$/i.test(file.name)) continue;
    const key = normalize(parts);
    if (indexed.has(key)) throw Error("Ambiguous document names in this folder.");
    indexed.set(key, file);
  }
  const names = [...indexed.keys()].sort();
  const key = preferred?.normalize() ?? names.find((k) => /^readme\.md$/i.test(k)) ?? names[0];
  const source = indexed.get(key);
  if (!source) throw Error("Select a folder containing a Markdown document.");
  return { id: crypto.randomUUID(), source, path: key.split("/"), grant: { id: crypto.randomUUID(), files: indexed } };
}
export async function attach(dir: Directory, current: Ref) {
  if (!("getFile" in current.source)) throw Error("Choose a Markdown file inside this folder.");
  const path = await dir.resolve(current.source);
  if (!path?.length) throw Error("Choose the folder containing this document.");
  const file = await walk(dir, path);
  const comparable = file as FileSystemFileHandleLike & { isSameEntry?(other: Source): Promise<boolean> };
  if (!comparable.isSameEntry || !(await comparable.isSameEntry(current.source)))
    throw Error("Document identity could not be verified.");
  current.path = path;
  current.grant = { id: crypto.randomUUID(), dir };
}
async function walk(dir: Directory, path: string[]) {
  for (const part of path.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: false });
  return dir.getFileHandle(path.at(-1)!, { create: false });
}
export async function sibling(current: Ref, href: string, refs: Iterable<Ref>): Promise<Ref> {
  const link = classifyLink(href);
  if (link.type !== "nested") throw Error("Invalid document link.");
  const grant = current.grant;
  if (!grant) throw Error("Use Open folder to allow access to linked Markdown files.");
  const path = resolveSibling(current.path, link.parts);
  const key = normalize(path);
  const source = grant.dir ? await walk(grant.dir, path) : grant.files?.get(key);
  if (!source) throw Error("Linked document unavailable in this folder.");
  for (const ref of refs) {
    if (ref.grant === grant && normalize(ref.path) === key) {
      if (source !== ref.source) {
        const h = source as FileSystemFileHandleLike & { isSameEntry?(other: Source): Promise<boolean> };
        if (!(await h.isSameEntry?.(ref.source))) throw Error("Linked file changed. Reopen the folder.");
      }
      return ref;
    }
  }
  return { source, grant, path, id: crypto.randomUUID() };
}
