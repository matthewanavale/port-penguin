// P2 (C27, C30): the Docker code becomes async and moves its daemon side to
// src/engine/daemon.ts. Two things must hold after the change:
//  1. The run-1 IDs and names in every golden step stay the same, so the
//     `Math.random` calls of a step keep their run-1 order (C27).
//  2. `docker` and `compose` have the shell `CmdFn` form and return a Promise
//     (C30), and the daemon object exists.
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeFakeDate, seededRandom, SEED, START_MS } from "./determinism";
import type { Golden, GoldenStep } from "./golden";
import { HOME_FILES } from "./ubuntu/home";
import { docker } from "../engine/docker";
import { compose } from "../engine/compose";
import { createHost } from "../engine/linux";
import { Context } from "../engine/shell/context";
import { Interp } from "../engine/shell/interp";
import type { Proc } from "../engine/shell/proc";
import { fresh, setState } from "../engine/state";
import type { DirNode } from "../engine/state";

const DAEMON = "../engine/daemon";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const run1 = import.meta.glob<Golden>("./golden-run1/*.json", {
  eager: true,
  import: "default",
});
const now = import.meta.glob<Golden>("./golden/*.json", {
  eager: true,
  import: "default",
});

/** Container and image IDs (12 or 64 hex digits) and generated names. */
const ID = /\b(?:[0-9a-f]{64}|[0-9a-f]{12})\b/g;
const NAME = /\b[a-z]+_[a-z]+\b/g;
const tokens = (s: GoldenStep): string[] =>
  "input" in s
    ? [...s.text.matchAll(ID), ...s.text.matchAll(NAME)].map((m) => m[0])
    : [];

describe("run-1 IDs and names stay the same in every golden step (C27)", () => {
  for (const [path, g] of Object.entries(now)) {
    const old = run1[path.replace("./golden/", "./golden-run1/")];
    if (!old) continue;
    it(path, () => {
      g.steps.forEach((step, i) => {
        const was = old.steps[i];
        if (!was || !("input" in step) || !("input" in was)) return;
        if (step.input !== was.input || step.reason) return;
        expect(tokens(step), `step ${i}: ${step.input}`).toEqual(tokens(was));
      });
    });
  }
});

function open(): Proc {
  const clock = makeFakeDate(START_MS);
  vi.useFakeTimers({ toFake: ["Date"], now: clock.now() });
  vi.spyOn(Math, "random").mockImplementation(seededRandom(SEED));
  const s = fresh();
  const homeDir = (s.fs.c.home as DirNode).c.cadet as DirNode;
  homeDir.c = {};
  for (const h of HOME_FILES)
    homeDir.c[h.path] = { t: "f", x: h.content, m: "rw-r--r--" };
  setState(s);
  const ctx = new Context();
  ctx.cwd = "/home/cadet";
  return new Interp(createHost({ history: () => [] })).proc(ctx);
}

describe("async Docker contract (C30)", () => {
  it("docker is a CmdFn that returns a Promise", () => {
    const sh = open();
    const r = (
      docker as unknown as (a: string[], s: Proc, io: unknown) => unknown
    )(["docker", "--version"], sh, sh.io);
    expect(r).toBeInstanceOf(Promise);
  });

  it("compose is a CmdFn that returns a Promise", () => {
    const sh = open();
    const r = (
      compose as unknown as (a: string[], s: Proc, io: unknown) => unknown
    )(["docker", "compose", "version"], sh, sh.io);
    expect(r).toBeInstanceOf(Promise);
  });

  it("the daemon module has one daemon object", async () => {
    const m = (await import(/* @vite-ignore */ DAEMON)) as Record<
      string,
      unknown
    >;
    expect(typeof m.daemon).toBe("object");
  });
});
