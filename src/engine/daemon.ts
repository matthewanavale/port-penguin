// C30: the daemon side of the Docker simulator. One module-level object owns
// the container main processes, the restart timers, the log followers, and
// the Redis servers. It reads the time and sets timers only through the
// engine clock (`clock.ts`). P2 gives the shape and empty hooks; later phases
// (P5 processes, restart and logs; P7 Redis) fill them in.
import { getClock } from "./clock";

/** A running main process of a container (P5). */
export interface MainProc {
  /** The container id. */
  id: string;
  /** Stops the process with a signal number; true when it ended. */
  signal(sig: number): boolean;
}

/** A `docker logs -f` follower (P5). */
export interface LogFollower {
  id: string;
  end(): void;
}

export interface Daemon {
  /** Main processes by container id. */
  procs: Map<string, MainProc>;
  /** Restart timers by container id (clock timer ids). */
  timers: Map<string, number>;
  /** Log followers by container id. */
  followers: Map<string, Set<LogFollower>>;
  /** Redis servers by container id (P7); the value is the server object. */
  redis: Map<string, unknown>;
  /** Sets a timer on the engine clock and tracks it for the container. */
  setTimer(id: string, ms: number, fn: () => void): void;
  /** Clears the tracked timer of a container. */
  clearTimer(id: string): void;
  /** Drops every process, timer, follower, and server (reset, new engine). */
  reset(): void;
}

export const daemon: Daemon = {
  procs: new Map(),
  timers: new Map(),
  followers: new Map(),
  redis: new Map(),
  setTimer(id, ms, fn) {
    this.clearTimer(id);
    this.timers.set(
      id,
      getClock().setTimer(ms, () => {
        this.timers.delete(id);
        fn();
      }),
    );
  },
  clearTimer(id) {
    const t = this.timers.get(id);
    if (t === undefined) return;
    getClock().clearTimer(t);
    this.timers.delete(id);
  },
  reset() {
    for (const id of [...this.timers.keys()]) this.clearTimer(id);
    for (const set of this.followers.values()) for (const f of set) f.end();
    this.procs.clear();
    this.followers.clear();
    this.redis.clear();
  },
};
