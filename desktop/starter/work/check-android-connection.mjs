import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { androidUdidPattern, openAndroidSession } from './android-appium-session.mjs';

export const androidConnectionTool = {
  name: 'check_android_connection',
  description: 'Check the local Android device through Appium UiAutomator2. Verifies the native window and a native element without launching a business flow.',
  inputSchema: { type: 'object', additionalProperties: false, properties: {
    deviceUdid: { type: 'string', pattern: androidUdidPattern.source },
  } },
};

export async function checkAndroidConnection(input = {}, onPhase = () => {}) {
  if (!input || Object.keys(input).some(key => key !== 'deviceUdid') ||
      input.deviceUdid !== undefined && (typeof input.deviceUdid !== 'string' ||
      !new RegExp(androidConnectionTool.inputSchema.properties.deviceUdid.pattern).test(input.deviceUdid))) {
    throw new Error('设备参数无效。多台 Android 设备在线时可传入 deviceUdid。');
  }
  const result = { platform: 'android', verification: 'native-connection', status: 'BLOCKED' };
  let session;
  try {
    onPhase('session');
    session = await openAndroidSession(input.deviceUdid,onPhase);
    if(session.helpers)result.helpers = session.helpers;
    onPhase('window');
    result.model = await session.adb('shell', 'getprop', 'ro.product.model');
    result.androidVersion = await session.adb('shell', 'getprop', 'ro.build.version.release');
    const size = /Width:\s*(\d+),\s*Height:\s*(\d+)/i.exec(await session.text('appium_get_window_size', {}));
    if (!size || !Number(size[1]) || !Number(size[2])) throw new Error('驱动未返回有效的窗口尺寸。');
    result.window = { width: Number(size[1]), height: Number(size[2]) };
    const element = await session.text('appium_find_element', { strategy: 'class name', selector: 'android.widget.FrameLayout' });
    if (!/^elementId '[^']+'/m.test(element)) throw new Error('未取得原生根控件引用。');
    Object.assign(result, { nativeElement: 'android.widget.FrameLayout', status: 'PASS' });
  } catch (error) {
    result.message = error.message;
    if (/^ANDROID_[A-Z_]+$/.test(error.code)) result.code = error.code;
    if (error.diagnostic) result.diagnostic = error.diagnostic;
  } finally {
    if (session) onPhase('release');
    try { await session?.close(); } catch {
      Object.assign(result, { status: 'ERROR', message: '本轮 Appium 会话未确认释放。' });
    }
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await checkAndroidConnection(process.argv[2] ? { deviceUdid: process.argv[2] } : {},
    phase => { if (process.connected) process.send({ phase }); });
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.status === 'PASS' ? 0 : 1;
}
