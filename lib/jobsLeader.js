/**
 * @file lib/jobsLeader.js
 * @description Picks ONE running copy of the app to run the background jobs
 * (3.32.0). With two copies behind a load balancer, every copy would
 * otherwise start the shift alert scheduler, grant expiry and the maps sync,
 * and every scheduled text would go out twice.
 *
 * How it works:
 *  - Each copy tries to hold a lock key in Valkey (SET NX PX). The holder is
 *    the "leader" and runs the jobs; the others serve pages and wait.
 *  - The leader renews the lock every `renewMs`. If it stops (reboot, crash,
 *    network loss), the lock expires after `ttlMs` and another copy takes it.
 *  - Renew and release only touch the lock while it still holds this copy's
 *    token (a short Lua script), so a copy never extends or deletes a lock
 *    another copy has since taken.
 *  - A leader that cannot renew for a whole `ttlMs` (Valkey unreachable)
 *    stops its jobs, because by then another copy may have taken over.
 *  - Without a Valkey client (local development) this copy is always the
 *    leader, so nothing changes for a single copy.
 */

import os from "node:os";
import crypto from "node:crypto";

/** Extend the lock only if it is still ours. */
const RENEW_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return 0`;

/**
 * Reject if a Valkey call has not answered within `ms`. The client queues
 * commands while it is disconnected instead of failing them, so without
 * this a lost connection would leave a renew waiting forever.
 *
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @returns {Promise<T>}
 */
function withTimeout(promise, ms) {
  let t;
  const timeout = new Promise((_, reject) => {
    t = setTimeout(() => reject(new Error(`no answer from Valkey in ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

/** Delete the lock only if it is still ours. */
const RELEASE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0`;

/**
 * Start competing for the jobs lock.
 *
 * @param {{
 *   client: import("redis").RedisClientType | null,
 *   key?: string,
 *   ttlMs?: number,
 *   renewMs?: number,
 *   onAcquire: () => void | Promise<void>,
 *   onLose: () => void | Promise<void>,
 *   log?: (...args: any[]) => void,
 *   logError?: (...args: any[]) => void,
 *   now?: () => number,
 * }} opts
 * @returns {{ isLeader: () => boolean, stop: () => Promise<void>, tick: () => Promise<void>, token: string }}
 */
export function startJobsLeader({
  client,
  key = "albanyjwparking:jobs-leader",
  ttlMs = 45_000,
  renewMs = 15_000,
  onAcquire,
  onLose,
  log = console.log,
  logError = console.error,
  now = Date.now,
}) {
  const token = `${os.hostname()}:${process.pid}:${crypto.randomBytes(6).toString("hex")}`;
  let leader = false;
  let lastRenewOk = 0;
  let stopped = false;
  let busy = false;
  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;

  const becomeLeader = async (why) => {
    leader = true;
    lastRenewOk = now();
    log(`[jobsLeader] jobs leader: this copy (${why})`);
    try {
      await onAcquire();
    } catch (err) {
      logError("[jobsLeader] Starting background jobs failed:", err);
    }
  };

  const loseLeader = async (why) => {
    if (!leader) return;
    leader = false;
    log(`[jobsLeader] jobs leader: other copy (${why})`);
    try {
      await onLose();
    } catch (err) {
      logError("[jobsLeader] Stopping background jobs failed:", err);
    }
  };

  const tick = async () => {
    if (stopped) return;
    // Checked even while a call is stuck: a leader that has not renewed
    // for a whole TTL must stop, since another copy may now hold the lock.
    if (leader && now() - lastRenewOk >= ttlMs) {
      await loseLeader("could not renew the lock in time");
    }
    if (busy) return;
    busy = true;
    try {
      if (leader) {
        try {
          const ok = await withTimeout(
            client.eval(RENEW_SCRIPT, { keys: [key], arguments: [token, String(ttlMs)] }),
            renewMs,
          );
          if (Number(ok) === 1) {
            lastRenewOk = now();
          } else {
            await loseLeader("lock taken by another copy");
          }
        } catch (err) {
          logError("[jobsLeader] Renew failed:", err?.message || err);
          if (now() - lastRenewOk >= ttlMs) {
            await loseLeader("could not renew the lock in time");
          }
        }
      } else {
        try {
          const res = await withTimeout(
            client.set(key, token, { NX: true, PX: ttlMs }),
            renewMs,
          );
          if (res === "OK") await becomeLeader("lock acquired");
        } catch (err) {
          logError("[jobsLeader] Acquire failed:", err?.message || err);
        }
      }
    } finally {
      busy = false;
    }
  };

  if (!client) {
    // Single copy without Valkey (development): always the leader.
    leader = true;
    log("[jobsLeader] jobs leader: this copy (no Valkey, single copy)");
    Promise.resolve()
      .then(onAcquire)
      .catch((err) => logError("[jobsLeader] Starting background jobs failed:", err));
  } else {
    log("[jobsLeader] jobs leader: waiting for the lock");
    tick();
    timer = setInterval(tick, renewMs);
    timer.unref?.();
  }

  const stop = async () => {
    stopped = true;
    if (timer) clearInterval(timer);
    if (leader && client) {
      try {
        await withTimeout(
          client.eval(RELEASE_SCRIPT, { keys: [key], arguments: [token] }),
          renewMs,
        );
      } catch (err) {
        logError("[jobsLeader] Release failed:", err?.message || err);
      }
    }
    if (leader) {
      leader = false;
      try {
        await onLose();
      } catch (err) {
        logError("[jobsLeader] Stopping background jobs failed:", err);
      }
    }
  };

  return { isLeader: () => leader, stop, tick, token };
}
