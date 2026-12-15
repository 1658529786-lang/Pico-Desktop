import { open, unlink } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

export async function acquireIosExecutionLock(path, runId, { waitMs = 5000, retryMs = 250 } = {}) {
  if (!Number.isSafeInteger(waitMs) || waitMs < 0 || !Number.isSafeInteger(retryMs) || retryMs <= 0 ||
      typeof runId !== 'string' || !runId.trim()) {
    throw new TypeError('iPhone 执行锁参数无效。');
  }
  const deadline = performance.now() + waitMs;
  let lock;
  do {
    try {
      lock = await open(path, 'wx');
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const remaining = deadline - performance.now();
      if (remaining <= 0) return null;
      await delay(Math.min(remaining, retryMs));
    }
  } while (performance.now() < deadline);
  if (!lock) return null;

  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, runId }));
    return lock;
  } catch (error) {
    // Only clean up the lock created by this call, and close it before unlinking on Windows.
    try {
      await lock.close();
      await unlink(path);
    } catch (cleanupError) {
      if (cleanupError.code !== 'ENOENT') {
        throw new AggregateError([error, cleanupError], '无法初始化并清理本轮 iPhone 执行锁。');
      }
    }
    throw error;
  }
}
