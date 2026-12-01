// P1 (C2, C30): `HostFs` behaves as the old file functions did. These cases
// encode the 2a permission, owner, and storage-cap rules through the `Fs`
// view, and the `norm(path, cwd, home)` form with no module-level cwd.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostFs, norm } from "./fs";
import type { Fs } from "./fs";
import { f, fresh, HOME, S, setState } from "./state";
import { LIM } from "./shell/limits";

let fs: Fs;
beforeEach(() => {
  setState(fresh());
  fs = new HostFs();
});
afterEach(() => {
  setState(fresh());
});

describe("norm(path, cwd, home)", () => {
  it("resolves relative paths against the cwd that the caller passes", () => {
    expect(norm("a/b", "/tmp", HOME)).toBe("/tmp/a/b");
    expect(norm("../x", "/tmp/w", HOME)).toBe("/tmp/x");
    expect(norm(".", "/etc", HOME)).toBe("/etc");
    expect(norm(undefined, "/etc", HOME)).toBe("/etc");
  });
  it("expands ~ to the home that the caller passes", () => {
    expect(norm("~", "/tmp", HOME)).toBe(HOME);
    expect(norm("~/a", "/tmp", HOME)).toBe(HOME + "/a");
    expect(norm("~/a", "/tmp", "/root")).toBe("/root/a");
  });
  it("does not go above the root", () => {
    expect(norm("../../..", "/a", HOME)).toBe("/");
  });
});

describe("HostFs reads", () => {
  it("stat finds a node, or null", () => {
    expect(fs.stat("/etc")?.t).toBe("d");
    expect(fs.stat("/nope/x")).toBeNull();
  });
  it("read returns text or the Linux error text", () => {
    expect(fs.read("/etc/os-release")).toHaveProperty("text");
    expect(fs.read("/nope")).toEqual({ err: "No such file or directory" });
    expect(fs.read("/etc")).toEqual({ err: "Is a directory" });
  });
  it("list returns the sorted names of a folder, or null", () => {
    const names = fs.list("/home/cadet");
    expect(names).toEqual([...(names as string[])].sort());
    expect(fs.list("/nope")).toBeNull();
  });
  it("sees S.fs live after setState", () => {
    S.fs.c.zz = f("hi");
    expect(fs.read("/zz")).toEqual({ text: "hi" });
    setState(fresh());
    expect(fs.read("/zz")).toEqual({ err: "No such file or directory" });
  });
});

describe("HostFs writes keep the 2a permission rules", () => {
  it("writes in /tmp, /var/log, and the home of cadet", () => {
    expect(fs.write("/tmp/a", "x")).toBeNull();
    expect(fs.write("/var/log/a", "x")).toBeNull();
    expect(fs.write(HOME + "/a", "x")).toBeNull();
    expect(fs.read("/tmp/a")).toEqual({ text: "x" });
  });
  it("append adds to the text", () => {
    fs.write("/tmp/a", "x");
    fs.write("/tmp/a", "y", true);
    expect(fs.read("/tmp/a")).toEqual({ text: "xy" });
  });
  it("refuses other paths with Permission denied", () => {
    expect(fs.write("/etc/motd", "x")).toBe("Permission denied");
    expect(fs.create("/etc/motd")).toBe("Permission denied");
    expect(fs.mkdir("/etc/d")).toBe("Permission denied");
    expect(fs.stat("/etc/motd")).toBeNull();
  });
  it("reports a missing parent, a folder target, and a file parent", () => {
    expect(fs.write("/tmp/no/such/a", "x")).toBe("No such file or directory");
    expect(fs.write("/tmp", "x")).toBe("Is a directory");
    fs.write("/tmp/f", "x");
    expect(fs.write("/tmp/f/g", "x")).toBe("Not a directory");
  });
  it("mkdir, rename, and remove work in a writable folder", () => {
    expect(fs.mkdir("/tmp/d")).toBeNull();
    expect(fs.stat("/tmp/d")?.t).toBe("d");
    fs.write("/tmp/d/a", "x");
    expect(fs.rename("/tmp/d/a", "/tmp/d/b")).toBeNull();
    expect(fs.stat("/tmp/d/a")).toBeNull();
    expect(fs.read("/tmp/d/b")).toEqual({ text: "x" });
    expect(fs.remove("/tmp/d/b")).toBeNull();
    expect(fs.stat("/tmp/d/b")).toBeNull();
    expect(fs.remove("/etc/hostname")).toBe("Permission denied");
  });
  it("chmod changes the mode text of a file in a writable folder", () => {
    fs.write("/tmp/a", "x");
    expect(fs.chmod("/tmp/a", "rwxr-xr-x")).toBeNull();
    expect(fs.stat("/tmp/a")?.m).toBe("rwxr-xr-x");
    expect(fs.chmod("/etc/hostname", "rwxrwxrwx")).toBe("Permission denied");
  });
  it("create sets the time of an existing file and keeps its text", () => {
    fs.write("/tmp/a", "x");
    expect(fs.create("/tmp/a")).toBeNull();
    expect(fs.read("/tmp/a")).toEqual({ text: "x" });
  });
  it("a file with mode r-- cannot be written", () => {
    fs.write("/tmp/a", "x");
    fs.chmod("/tmp/a", "r--r--r--");
    expect(fs.write("/tmp/a", "y")).toBe("Permission denied");
  });
});

describe("HostFs counts storage (D21)", () => {
  it("usage is the total length of file text", () => {
    const before = fs.usage();
    fs.write("/tmp/a", "12345");
    expect(fs.usage()).toBe(before + 5);
    fs.write("/tmp/a", "12", false);
    expect(fs.usage()).toBe(before + 2);
  });
  it("a write past LIM.storage fails and keeps the old text", () => {
    fs.write("/tmp/a", "old");
    const room = LIM.storage - fs.usage();
    expect(fs.write("/tmp/b", "x".repeat(room + 1))).toBe(
      "No space left on device",
    );
    expect(fs.write("/tmp/a", "x".repeat(room + 10))).toBe(
      "No space left on device",
    );
    expect(fs.read("/tmp/a")).toEqual({ text: "old" });
    expect(fs.write("/tmp/c", "x".repeat(room))).toBeNull();
  });
});
