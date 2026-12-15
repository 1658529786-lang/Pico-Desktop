import { loadAppiumToolchain } from './appium-toolchain.mjs';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
const iosDeviceLockedCode='IOS_DEVICE_LOCKED';

const bundleId = 'com.hntgnh.health';
const registryPath = '/remotexpc/tunnels';
const defaultRegistryPort = 43000;
const holdMs = 20;
const pointTolerance = 2;
const allowedEnvironment = /^(?:path|systemroot|systemdrive|windir|temp|tmp|comspec|userprofile|homedrive|homepath|localappdata|appdata|programdata)$/i;

export function wdaLaunchIssue(message) {
  if (/has not been explicitly trusted|invalid code signature|inadequate entitlements|untrusted developer/i.test(message)) {
    return 'iOS 拒绝启动已安装的 WDA。若手机提示「无法验证 App」，请检查 Wi-Fi 代理，换无代理的网络或个人热点后重试。若「设置 → 通用 → VPN 与设备管理」中有对应的开发者 App，请核对团队身份后按提示验证。若已信任，请核对证书、描述文件和签名权限';
  }
  return '';
}

export function isIosDeviceLockedError(message) {
  return /\bthe device is locked with a passcode\b/i.test(message);
}

async function registryRequest(port, path) {
  try {
    return await fetch(`http://127.0.0.1:${port}${registryPath}${path}`, {
      redirect: 'error', signal: AbortSignal.timeout(900),
    }).then(async response => response.ok ? await response.json() : null);
  } catch {
    return null;
  }
}

async function openTunnel(port, udid, script, env) {
  const devicePath = '/' + encodeURIComponent(udid);
  const ready = async () => {
    const entry = await registryRequest(port, devicePath);
    return entry?.udid === udid && typeof entry.address === 'string' && Number.isInteger(entry.rsdPort) &&
      entry.services && Object.keys(entry.services).length > 0;
  };
  if (await ready()) return async () => {};

  const metadata = await registryRequest(port, '/metadata');
  const registryRunning = Number.isInteger(metadata?.totalTunnels) && Number.isInteger(metadata?.activeTunnels);
  let tunnel;
  let exited = false;
  let exit;
  let stage = registryRunning ? '已启动注册服务' : '启动注册服务';
  let startupError;
  const close = async () => {
    if (!tunnel || exited) return;
    tunnel.kill();
    await Promise.race([exit, delay(3000, undefined, { ref: false })]);
    if (!exited) throw new Error('未能关闭本轮启动的 RemoteXPC 隧道。');
  };
  if (!registryRunning) {
    tunnel = spawn(process.execPath, [script, '--tunnel-registry-port', String(port), '--udid', udid], {
      env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const inspectOutput = buffer => {
      const output = buffer.toString();
      if (/must be run as Administrator/.test(output)) startupError = 'RemoteXPC 要求管理员终端。';
      else if (/None of the requested UDID/.test(output)) startupError = 'RemoteXPC 的 USB 服务未识别到本轮目标 iPhone。';
      else if (/EADDRINUSE/.test(output)) startupError = 'RemoteXPC 注册端口已被其他进程占用。';
      else if (/Failed to create tunnel|Error during tunnel setup/.test(output)) startupError = 'RemoteXPC 未能完成设备隧道或服务发现。';
      if (/Published tunnel catalog/.test(output)) stage = '已发布设备服务';
      else if (/Discovering RSD services/.test(output)) stage = '发现设备服务';
      else if (/Processing device/.test(output)) stage = '连接目标设备';
      else if (/Connecting to usbmuxd/.test(output)) stage = '连接 USB 服务';
      else if (/Tunnel Registry Server started/.test(output)) stage = '已启动注册服务';
    };
    tunnel.stdout.on('data', inspectOutput);
    tunnel.stderr.on('data', inspectOutput);
    exit = new Promise(done => {
      tunnel.once('error', () => { startupError = '无法启动本机 RemoteXPC 进程。'; });
      tunnel.once('close', () => { exited = true; done(); });
    });
  }
  try {
    const deadline = performance.now() + 75000;
    do {
      if (await ready()) return close;
      if (exited) break;
      await delay(250);
    } while (performance.now() < deadline);
    throw new Error(startupError ?? `RemoteXPC 未返回目标 iPhone 的可用服务，最后阶段为「${stage}」。`);
  } catch (error) {
    await close();
    throw error;
  }
}

function isVisible(element) {
  if (element.getAttribute('visible') !== 'true') return false;
  for (let ancestor = element.parentNode; ancestor?.nodeType === 1; ancestor = ancestor.parentNode) {
    if (ancestor.getAttribute('visible') === 'false') return false;
  }
  return true;
}

function readRect(element) {
  const rect = {};
  for (const key of ['x', 'y', 'width', 'height']) {
    const value = element.getAttribute(key);
    if (!value || !Number.isFinite(Number(value))) return null;
    rect[key] = Number(value);
  }
  return rect;
}

function containsPoint(rect, point) {
  return point.x >= rect.x && point.y >= rect.y && point.x < rect.x + rect.width && point.y < rect.y + rect.height;
}

export async function openIosNativeTouch({ udid, platformVersion }) {
  if (!/^[0-9a-f-]{16,64}$/i.test(udid ?? '') || !/^\d+(?:\.\d+){0,4}$/.test(platformVersion ?? '')) {
    throw new Error('缺少已核实的 iPhone 标识或系统版本。');
  }
  const { mcpModules: modules } = await loadAppiumToolchain();
  const entry = modules && resolve(modules, 'appium-mcp/dist/index.js');
  const tunnelScript = modules && resolve(modules, 'appium-xcuitest-driver/scripts/tunnel-creation.mjs');
  if (!entry || !existsSync(entry) || !existsSync(tunnelScript)) throw new Error('本机缺少 Appium MCP 或 RemoteXPC 工具。');

  const importLocal = file => import(pathToFileURL(resolve(modules, file)).href);
  const [{ Client }, { StdioClientTransport }, { DOMParser }, { strongbox, BaseItem }] = await Promise.all([
    importLocal('@modelcontextprotocol/sdk/dist/esm/client/index.js'),
    importLocal('@modelcontextprotocol/sdk/dist/esm/client/stdio.js'),
    importLocal('@xmldom/xmldom/lib/index.js'),
    importLocal('@appium/strongbox/build/lib/index.js'),
  ]);
  const storedPort = Number(await new BaseItem('tunnelRegistryPort', strongbox('appium-xcuitest-driver')).read());
  const port = Number.isInteger(storedPort) && storedPort > 0 && storedPort <= 65535 ? storedPort : defaultRegistryPort;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowedEnvironment.test(key)));
  const closeTunnel = await openTunnel(port, udid, tunnelScript, env);
  const client = new Client({ name: 'hospital-ios-native-touch', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry], stderr: 'ignore',
    env: { ...env, AI_VISION_ENABLED: 'false' } });
  let sessionId;
  let closing;
  let viewport;

  async function call(name, args, description, timeout = 15000) {
    let result;
    try {
      result = await client.callTool({ name, arguments: args }, undefined, { timeout });
    } catch {
      throw new Error(description);
    }
    const message = result.content.filter(item => item.type === 'text').map(item => item.text).join('\n');
    if (result.isError) {
      if (name === 'appium_session_management' && args.action === 'create' && isIosDeviceLockedError(message)) {
        const error = new Error(description + ' 驱动确认设备处于密码锁定状态。');
        error.code = iosDeviceLockedCode;
        throw error;
      }
      const reason = wdaLaunchIssue(message) || [
        [/NotFound|application.+not installed/i, '设备未能打开已配置的 WDA Runner'],
        [/socket hang up|ECONNRESET|ECONNREFUSED/i, 'WDA 连接被断开或拒绝'],
        [/timeout|timed out/i, '等待设备或 WDA 超时'],
        [/trust|not valid|signature/i, '设备信任或签名检查失败'],
        [/RemoteXPC|RSD/i, 'RemoteXPC 会话初始化失败'],
      ].find(([pattern]) => pattern.test(message))?.[1];
      throw new Error(reason ? description + ' ' + reason + '。' : description);
    }
    return message;
  }

  function close() {
    closing ??= (async () => {
      try {
        if (sessionId) await call('appium_session_management', { action: 'delete', sessionId }, 'Appium 会话关闭失败。', 8000);
      } finally {
        try { await client.close(); } finally { await closeTunnel(); }
      }
    })();
    return closing;
  }

  try {
    // The first Windows launch may be delayed while the driver files are
    // scanned. Only extend MCP initialization, never repeat a device action.
    await client.connect(transport, { timeout: 90000 });
    const session = await call('appium_session_management', { action: 'create', platform: 'ios', capabilities: JSON.stringify({
      platformName: 'iOS', 'appium:automationName': 'XCUITest', 'appium:udid': udid, 'appium:platformVersion': platformVersion,
      'appium:bundleId': bundleId, 'appium:usePreinstalledWDA': true, 'appium:updatedWDABundleId': 'com.hntgnh.qa.wda',
      'appium:noReset': true, 'appium:autoLaunch': false, 'appium:shouldTerminateApp': false, 'appium:forceAppLaunch': false,
      'appium:wdaStartupRetries': 1, 'appium:wdaLaunchTimeout': 20000,
    }) }, 'Appium 未能连接已安装的 iPhone WebDriverAgent。', 55000);
    sessionId = session.match(/\biOS session created successfully with ID: ([\w-]+)/i)?.[1];
    if (!sessionId) throw new Error('Appium 未确认原生会话。');
  } catch (error) {
    await close();
    throw error;
  }

  return {
    async checkWindow() {
      const size = await call('appium_get_window_size', { sessionId }, '无法读取 iPhone 原生窗口。');
      const rect = /Width:\s*(\d+),\s*Height:\s*(\d+)/i.exec(size);
      if (!rect || !Number(rect[1]) || !Number(rect[2])) throw new Error('驱动未返回有效的 iPhone 窗口尺寸。');
      const element = await call('appium_find_element', {
        sessionId, strategy: 'class name', selector: 'XCUIElementTypeWindow',
      }, 'WDA 未能取得原生窗口控件，请解锁手机并保持屏幕点亮。');
      if (!/^elementId '[^']+'/m.test(element)) throw new Error('驱动未返回有效的 iPhone 窗口控件。');
      return { window: { width: Number(rect[1]), height: Number(rect[2]) }, nativeElement: 'XCUIElementTypeWindow' };
    },
    async activateApp() {
      await call('appium_app_lifecycle', { action: 'activate', sessionId, id: bundleId }, 'Appium 未能打开目标应用。');
    },
    async sendToBackground() {
      await call('appium_app_lifecycle', { action: 'background', sessionId, seconds: -1 }, 'Appium 未能将目标应用退到后台。');
    },
    async appState() {
      const result = await call('appium_app_lifecycle', { action: 'query_state', sessionId, id: bundleId },
        'Appium 未能查询目标应用的前后台状态。');
      const state = result.match(/\bstate: ([0-4]) \(/u)?.[1];
      if (state === undefined) throw new Error('Appium 未返回可识别的应用状态。');
      return Number(state);
    },
    async resolveViewport({ width, height }) {
      viewport = null;
      if (closing || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw new Error('无法核对 WebView 的有效视口。');
      }
      const source = await call('appium_get_page_source', { sessionId }, 'Appium 未能读取 iPhone 原生控件树。');
      const xml = source.match(/```xml\s+([\s\S]+?)```/)?.[1]?.trim();
      if (!xml || !xml.startsWith('<')) throw new Error('Appium 未返回可解析的 iPhone 原生控件树。');
      let doc;
      try {
        doc = new DOMParser({ onError(level) {
          if (level !== 'warning') throw new Error('Invalid XML');
        } }).parseFromString(xml, 'application/xml');
      } catch {
        throw new Error('Appium 返回的原生控件树格式不完整。');
      }
      const views = Array.from(doc.getElementsByTagName('XCUIElementTypeWebView')).filter(isVisible).map(readRect).filter(Boolean);
      const matches = views.filter(rect => rect.x >= 0 && rect.y >= 0 && Math.abs(rect.width - width) <= pointTolerance &&
        Math.abs(rect.height - height) <= pointTolerance);
      const rectangles = new Map(matches.map(rect => [JSON.stringify(rect), rect]));
      if (rectangles.size !== 1) {
        const sizes = views.slice(0, 12).map(rect => `${rect.width}×${rect.height}`).join('、') || '无';
        throw new Error(`WebView 视口 ${width}×${height} 未匹配唯一可见的原生边界。原生尺寸 ${sizes}。`);
      }
      viewport = rectangles.values().next().value;
      return { ...viewport };
    },
    async perform(points, intervalMs) {
      if (closing || !viewport || !Array.isArray(points) || points.length < 2 || points.length > 10 ||
          !Number.isInteger(intervalMs) || intervalMs <= holdMs || intervalMs > 200 ||
          points.some(point => !Number.isInteger(point?.x) || !Number.isInteger(point?.y) || !containsPoint(viewport, point))) {
        throw new Error('原生触摸坐标或间隔不符合已核实的 WebView 点击条件。');
      }
      // WDA starts each path at the end of its initial move.
      const actions = points.map(({ x, y }, index) => ({
        type: 'pointer', id: `ios-test-tap-${index}`, parameters: { pointerType: 'touch' }, actions: [
          { type: 'pointerMove', duration: index * intervalMs, origin: 'viewport', x, y },
          { type: 'pointerDown', button: 0 },
          { type: 'pause', duration: holdMs },
          { type: 'pointerUp', button: 0 },
        ],
      }));
      const result = await call('appium_perform_actions', { sessionId, actions }, 'WDA 未能执行本轮原生触摸序列。');
      if (result.trim() !== `Successfully performed ${actions.length} input source(s).`) {
        throw new Error('Appium 未确认原生触摸序列已执行。');
      }
      return { count: points.length, intervalMs };
    },
    close,
  };
}
