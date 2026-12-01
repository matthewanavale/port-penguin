// Paths and the file system view. Ported from index.html:379-408 at 5e96ce5.
// No module-level folder or root: a path resolves against the cwd that the
// caller passes, and a lookup goes through the `Fs` that the caller passes.
import { HOME } from "./state";
import type { DirNode, FsNode } from "./state";
import { norm } from "./fs";
import type { Fs } from "./fs";

export function get(
  fs: Fs,
  cwd: string,
  p?: string | null,
  home: string = HOME,
): FsNode | null {
  return fs.stat(norm(p, cwd, home));
}

/** `get` for a path that the caller knows is a folder. */
export function getDir(
  fs: Fs,
  cwd: string,
  p?: string | null,
  home: string = HOME,
): DirNode {
  return get(fs, cwd, p, home) as DirNode;
}

export function split(
  cwd: string,
  p: string,
  home: string = HOME,
): [string, string] {
  const a = norm(p, cwd, home);
  const i = a.lastIndexOf("/");
  return [a.slice(0, i) || "/", a.slice(i + 1)];
}

export const base = (cwd: string, p: string): string => split(cwd, p)[1] || "/";

export const disp = (p: string): string =>
  p === HOME ? "~" : p.startsWith(HOME + "/") ? "~" + p.slice(HOME.length) : p;
