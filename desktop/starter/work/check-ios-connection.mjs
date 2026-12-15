import { randomUUID } from 'node:crypto';
import { mkdir, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireIosExecutionLock } from './ios-execution-lock.mjs';
import { openIosNativeTouch } from './ios-native-touch.mjs';

const runs = fileURLToPath(new URL('../outputs/runs/', import.meta.url));

// Only prove WDA can read a window. Do not activate an app, collect page
// text, take a screenshot or interact with the current screen.
export async function checkIosConnection({ udid, platformVersion }, {
  root = runs, connect = openIosNativeTouch, onPhase = () => {},
} = {}) {
  const result = { platform: 'ios', verification: 'native-connection', status: 'BLOCKED' };
  if (!/^(?:[0-9a-f]{8}-[0-9a-f]{16}|[0-9a-f]{40})$/i.test(udid ?? '') ||
      !/^\d+(?:\.\d+){0,3}$/.test(platformVersion ?? '')) {
    return { ...result, message: '请重新识别已信任的 iPhone 和系统版本。' };
  }
  const file = join(root, 'ios.lock');
  let lock, session;
  try {
    await mkdir(root, { recursive: true });
    lock = await acquireIosExecutionLock(file, 'connection-' + randomUUID(), { waitMs: 0 });
    if (!lock) return { ...result, message: '另一个任务正在使用 iPhone，请等待其释放。' };
    onPhase('session');
    session = await connect({ udid, platformVersion });
    onPhase('window');
    const view = await session.checkWindow();
    Object.assign(result, { iosVersion: platformVersion, ...view, status: 'PASS' });
  } catch (error) {
    result.message = String(error.message).replaceAll(udid, '[设备]').slice(0, 320);
  } finally {
    if (session) onPhase('release');
    try { await session?.close(); } catch {
      Object.assign(result, { status: 'ERROR', message: '本轮 Appium 会话或隧道未确认释放。' });
    }
    if (lock) {
      try { await lock.close(); await unlink(file); } catch {
        Object.assign(result, { status: 'ERROR', message: '本轮 iPhone 执行锁未确认释放。' });
      }
    }
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await checkIosConnection({ udid: process.argv[2], platformVersion: process.argv[3] },
    { onPhase: phase => { if (process.connected) process.send({ phase }); } });
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.status === 'PASS' ? 0 : 1;
}
