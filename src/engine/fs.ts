// C2, C30: the file-system view. Every file access goes through an `Fs`.
// `HostFs` wraps `S.fs` and keeps every 2a rule: where `cadet` may write, the
// storage cap (D21), and the file times (D18). Paths that reach an `Fs` method
// are absolute and normal (use `norm` first).
import { clockNow } from "./clock";
import { d, f, S } from "./state";
import type { DirNode, FileNode, FsNode } from "./state";
import { LIM } from "./shell/limits";

export type FsError =
  | "No such file or directory"
  | "Is a directory"
  | "Permission denied"
  | "No space left on device"
  | "Not a directory"
  | "File exists";

export interface Fs {
  /** The node at a path, or null. The node is read-only data: never change it. */
  stat(path: string): FsNode | null;
  /** The text of a file, or the Linux error text. */
  read(path: string): { text: string } | { err: FsError };
  /** The sorted names in a folder, or null when the path is not a folder. */
  list(path: string): string[] | null;
  /**
   * Writes text to a file and makes the file when it is new. A write that does
   * not make the file longer is never refused for the storage cap. `touch`
   * false keeps the time of an existing file.
   */
  write(
    path: string,
    text: string,
    append?: boolean,
    touch?: boolean,
  ): FsError | null;
  /** Makes an empty file, or sets the time of a node that exists. */
  create(path: string, when?: number): FsError | null;
  mkdir(path: string): FsError | null;
  /**
   * Removes a node and everything below it. `touchParent` false keeps the
   * time of the folder (some commands do not change it).
   */
  remove(path: string, touchParent?: boolean): FsError | null;
  rename(from: string, to: string): FsError | null;
  /** Sets the mode text (for example `rwxr-xr-x`). */
  chmod(path: string, mode: string): FsError | null;
  /** Puts a node that the caller made (a copy, an extracted file) at a path. */
  put(path: string, node: FsNode, touchParent?: boolean): FsError | null;
  /** Whether the user of this view may create, change, or remove at a path. */
  canWrite(path: string): boolean;
  /** Makes the file `/dev/fd/N` (and its folders) for a process substitution. */
  devFd(n: number): string;
  /** Removes `/dev/fd`, and `/dev` when it is empty. */
  devFdClean(): void;
  /** Total size of all file text, in characters (the caps count this). */
  usage(): number;
}

/** Sets the change time of a node that the caller owns (new, or a copy). */
export function stamp(n: FsNode): void {
  (n as { mtime?: number }).mtime = clockNow();
}

/**
 * An absolute path from `p`: `~` becomes `home`, a relative path starts at
 * `cwd`, and `.` and `..` are resolved.
 */
export function norm(
  p: string | null | undefined,
  cwd: string,
  home: string,
): string {
  if (p === undefined || p === null) p = ".";
  if (p === "~" || p.startsWith("~/")) p = home + p.slice(1);
  if (!p.startsWith("/")) p = cwd + "/" + p;
  const out: string[] = [];
  for (const s of p.split("/")) {
    if (!s || s === ".") continue;
    if (s === "..") out.pop();
    else out.push(s);
  }
  return "/" + out.join("/");
}

/**
 * Folders where the learner may create and change files. `/var/log` stays
 * open because task 68 (`rm /var/log/crane-debug.log`) needs it.
 */
export function hostCanWrite(abs: string): boolean {
  return (
    abs === "/var/log" ||
    abs.startsWith("/var/log/") ||
    abs === "/tmp" ||
    abs.startsWith("/tmp/") ||
    abs === "/home/cadet" ||
    abs.startsWith("/home/cadet/") ||
    abs === "/dev/null" ||
    abs.startsWith("/dev/fd/")
  );
}

const parentOf = (abs: string): string =>
  abs.slice(0, abs.lastIndexOf("/")) || "/";
const baseOf = (abs: string): string => abs.slice(abs.lastIndexOf("/") + 1);

export class HostFs implements Fs {
  stat(path: string): FsNode | null {
    let n: FsNode = S.fs;
    for (const s of path.split("/").filter(Boolean)) {
      if (n.t !== "d" || !n.c[s]) return null;
      n = n.c[s];
    }
    return n;
  }

  read(path: string): { text: string } | { err: FsError } {
    const n = this.stat(path);
    if (!n) return { err: "No such file or directory" };
    if (n.t === "d") return { err: "Is a directory" };
    if (n.m[0] !== "r") return { err: "Permission denied" };
    return { text: n.x };
  }

  list(path: string): string[] | null {
    const n = this.stat(path);
    if (!n || n.t !== "d") return null;
    return Object.keys(n.c).sort();
  }

  canWrite(path: string): boolean {
    return hostCanWrite(path);
  }

  /** The folder of a new or removed entry must be writable. */
  private folderWritable(abs: string): boolean {
    const par = parentOf(abs);
    return this.canWrite(par === "/" ? "/" : par + "/x");
  }

  /** The parent folder of a path, or the error for why there is none. */
  private parent(abs: string): DirNode | FsError {
    const dn = this.stat(parentOf(abs));
    if (!dn) return "No such file or directory";
    if (dn.t !== "d") return "Not a directory";
    return dn;
  }

  write(
    path: string,
    text: string,
    append = false,
    touch = true,
  ): FsError | null {
    const dn = this.parent(path);
    if (typeof dn === "string") return dn;
    const name = baseOf(path);
    const ex = dn.c[name];
    if (ex && ex.t === "d") return "Is a directory";
    if (
      !this.canWrite(path) ||
      (ex && ex.m[1] !== "w") ||
      (!ex && dn.m[1] !== "w")
    )
      return "Permission denied";
    let node: FileNode;
    if (ex) node = ex;
    else {
      node = f("");
      stamp(node);
      dn.c[name] = node;
    }
    const next = append ? node.x + text : text;
    if (
      next.length > node.x.length &&
      this.usage() - node.x.length + next.length > LIM.storage
    )
      return "No space left on device";
    node.x = next;
    delete node.sz;
    if (touch) stamp(node);
    return null;
  }

  create(path: string, when?: number): FsError | null {
    const ex = this.stat(path);
    if (ex) {
      if (!this.canWrite(path)) return "Permission denied";
      (ex as { mtime?: number }).mtime = when ?? clockNow();
      return null;
    }
    const dn = this.parent(path);
    if (typeof dn === "string") return dn;
    if (!this.folderWritable(path)) return "Permission denied";
    const nf = f("");
    if (when !== undefined) nf.mtime = when;
    else stamp(nf);
    dn.c[baseOf(path)] = nf;
    stamp(dn);
    return null;
  }

  mkdir(path: string): FsError | null {
    const dn = this.parent(path);
    if (typeof dn === "string") return dn;
    if (dn.c[baseOf(path)]) return "File exists";
    if (!this.folderWritable(path)) return "Permission denied";
    const nd = d({});
    stamp(nd);
    dn.c[baseOf(path)] = nd;
    stamp(dn);
    return null;
  }

  remove(path: string, touchParent = true): FsError | null {
    if (!this.stat(path)) return "No such file or directory";
    if (!this.folderWritable(path)) return "Permission denied";
    const dn = this.stat(parentOf(path)) as DirNode;
    delete dn.c[baseOf(path)];
    if (touchParent) stamp(dn);
    return null;
  }

  rename(from: string, to: string): FsError | null {
    const node = this.stat(from);
    if (!node) return "No such file or directory";
    const par = this.parent(to);
    if (typeof par === "string") return par;
    if (!this.folderWritable(to) || !this.folderWritable(from))
      return "Permission denied";
    const sp = this.stat(parentOf(from)) as DirNode;
    delete sp.c[baseOf(from)];
    par.c[baseOf(to)] = node;
    stamp(sp);
    stamp(par);
    return null;
  }

  chmod(path: string, mode: string): FsError | null {
    const n = this.stat(path);
    if (!n) return "No such file or directory";
    if (!this.canWrite(path)) return "Permission denied";
    n.m = mode;
    return null;
  }

  put(path: string, node: FsNode, touchParent = true): FsError | null {
    const dn = this.parent(path);
    if (typeof dn === "string") return dn;
    if (!this.folderWritable(path)) return "Permission denied";
    dn.c[baseOf(path)] = node;
    if (touchParent) stamp(dn);
    return null;
  }

  devFd(n: number): string {
    const root = S.fs;
    const dev = (root.c.dev ??= d({}));
    if (dev.t === "d") {
      const fd = (dev.c.fd ??= d({}));
      if (fd.t === "d") fd.c[String(n)] = { t: "f", x: "", m: "rw-------" };
    }
    return `/dev/fd/${n}`;
  }

  devFdClean(): void {
    const root = S.fs;
    const dev = root.c.dev;
    if (dev && dev.t === "d") {
      delete dev.c.fd;
      if (!Object.keys(dev.c).length) delete root.c.dev;
    }
  }

  usage(): number {
    let n = 0;
    const walk = (d: DirNode) => {
      for (const k in d.c) {
        const c = d.c[k];
        if (c.t === "d") walk(c);
        else n += c.x.length;
      }
    };
    walk(S.fs);
    return n;
  }
}

/** The view of the host. It reads `S.fs` at each call, so `setState` is seen. */
export const hostFs: Fs = new HostFs();
