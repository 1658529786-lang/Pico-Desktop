import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { loadAppiumToolchain } from './appium-toolchain.mjs';
import { androidHelpers } from './android-helpers.mjs';
class Blocked extends Error {}

const exec = promisify(execFile);
const systemEnv = /^(path|systemroot|systemdrive|windir|temp|tmp|comspec|userprofile|homedrive|homepath|localappdata|appdata|programdata|pathext)$/i;
export const androidUdidPattern = /^[A-Za-z0-9._:\[\]-]{1,128}$/;
export const androidBlocked = (code, message) => Object.assign(new Blocked(message), { code });

// Match the complete driver error before stripping its command line. The path on
// Windows can be longer than the old limit, with the actual error at the end.
export function androidFailure(error) {
  const text = [error?.message, error?.stderr, error?.stdout].filter(Boolean).join('\n');
  const exit = /(?:exited with code|exit code[:=]?)\s*(-?\d{1,5})\b/i.exec(text)?.[1];
  const rule = [
    [/unauthorized|user denied debugging/i, 'UNAUTHORIZED', '请解锁手机，在 USB 调试授权提示中允许这台受信任的电脑。'],
    [/device.*(?:offline|not found)|no devices?\/emulators? found|transport error/i, 'OFFLINE', 'ADB 与手机断开了连接。请检查数据线并重新识别设备。'],
    [/INSTALL_FAILED_USER_RESTRICTED|install canceled by user|installation.*blocked by policy/i, 'INSTALL_RESTRICTED', '手机拒绝安装 Appium 辅助组件。请解锁并确认安装提示，小米或 Redmi 测试机请检查「USB 安装」。'],
    [/INSTALL_FAILED_UPDATE_INCOMPATIBLE|signatures do not match/i, 'SIGNATURE_CONFLICT', '已有的 Appium 辅助组件与本次签名不一致。请让设备管理员确认版本后再试，Pico 没有卸载已有应用。'],
    [/INSTALL_FAILED_INSUFFICIENT_STORAGE|no space left on device/i, 'STORAGE', '手机剩余空间不足，无法安装 Appium 辅助组件。'],
    [/INSTALL_FAILED_VERSION_DOWNGRADE/i, 'HELPER_VERSION', '手机上的 Appium 辅助组件版本更高。请核对工具版本，Pico 不会自动降级。'],
    [/requires:android\.permission\.WRITE_SECURE_SETTINGS|appium\/issues\/13802|hidden_api_policy|hidden api policy/i, 'SECURE_SETTINGS', '手机拒绝修改系统调试设置。小米或 Redmi 专用测试机可在「开发者选项」核对「USB 调试（安全设置）」。只授权可信电脑。'],
    [/INJECT_EVENTS|injecting.*events/i, 'INPUT_PERMISSION', '手机不允许远程输入。小米或 Redmi 测试机请核对「USB 调试（安全设置）」。'],
    [/not allowed to access user|INTERACT_ACROSS_USERS/i, 'PROFILE', '当前用户空间不允许访问辅助组件。请解锁正在测试的用户空间，检查工作资料策略。'],
    [/EADDRINUSE|cannot bind|address already in use/i, 'PORT_IN_USE', '调试端口已被占用。请先检查其他正在运行的测试或手机助手。'],
    [/timed out|timeout|ETIMEDOUT/i, 'TIMEOUT', '原生连接超时。请保持手机解锁，确认 USB 调试及辅助组件安装提示后重试。'],
    [/permission denial|permission denied|securityexception/i, 'PERMISSION', '手机拒绝了调试操作，请检查开发者选项和设备管理策略。'],
    [/instrumentation.*(?:fail|not running)|uiautomator2.*(?:crash|not running)/i, 'INSTRUMENTATION', 'UiAutomator2 未能运行，请检查手机是否允许测试辅助组件在后台运行。'],
    [/adbExec|adb\.exe|adb: error/i, 'ADB_EXEC', 'ADB 命令未成功。请检查 USB 授权、手机上的安装提示和设备状态。'],
  ].find(([match]) => match.test(text));
  const [, reason, message] = rule || [null, 'SESSION_UNAVAILABLE', 'Android 原生会话未建立。请保持手机解锁并重新验证。'];
  const command = /hidden_api_policy|appium\/issues\/13802/i.test(text) ? 'Android 系统调试设置'
    : /INSTALL_FAILED|install(?:-multiple)?\s+.*apk/i.test(text) ? '安装辅助组件'
    : /instrumentation/i.test(text) ? '启动 UiAutomator2' : /adbExec|adb\.exe/i.test(text) ? 'ADB' : 'Appium';
  const result = androidBlocked('ANDROID_' + reason, message);
  result.diagnostic = { command, ...(exit && {exitCode: Number(exit)}), ...(reason === 'SECURE_SETTINGS' && { permission: 'WRITE_SECURE_SETTINGS' }) };
  return result;
}

export function androidCapabilities(serial) {
  return {
    'appium:udid': serial, 'appium:noReset': true, 'appium:autoLaunch': false,
    'appium:autoGrantPermissions': false, 'appium:skipUnlock': true, 'appium:newCommandTimeout': 180,
    // Some OEMs disallow the optional hidden-API settings write and its reset.
    // Leave that decision to Android. A real session and window are still required.
    'appium:ignoreHiddenApiPolicyError': true,
    'appium:adbExecTimeout': 120000, 'appium:uiautomator2ServerInstallTimeout': 180000,
  };
}

export async function openAndroidSession(deviceUdid, onPhase = () => {}) {
  if (deviceUdid !== undefined && (typeof deviceUdid !== 'string' || !androidUdidPattern.test(deviceUdid))) {
    throw new Error('Android 设备序列号无效。');
  }
  const { mcpModules, sdkRoot, javaHome } = await loadAppiumToolchain();
  if (!mcpModules || !sdkRoot || !javaHome) {
    throw androidBlocked('ANDROID_TOOLCHAIN_UNAVAILABLE', '本机需配置 Appium MCP、Android SDK 和 JDK 路径。');
  }
  const adbPath = join(sdkRoot, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
  const runAdb = async args => {
    try {return (await exec(adbPath, args, { timeout: 12000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 })).stdout.trim();}
    catch(error){
      if(args.includes('pidof') && error.code === 1 && !error.stderr?.trim())return '';
      throw androidFailure(error);
    }
  };
  const devices = (await runAdb(['devices'])).split(/\r?\n/).map(line => line.trim().split(/\s+/))
    .filter(([serial, state]) => androidUdidPattern.test(serial) && state === 'device' && (!deviceUdid || serial === deviceUdid));
  if (devices.length !== 1) {
    throw androidBlocked('ANDROID_DEVICE_UNAVAILABLE', devices.length
      ? '多台 Android 设备在线，请用 TEST_ANDROID_UDID 指定目标设备。' : 'ADB 当前没有已连接且已授权的目标 Android 设备。');
  }
  const serial = devices[0][0];
  const adb = (...args) => runAdb(['-s', serial, ...args]);
  const sdk = entry => import(pathToFileURL(resolve(mcpModules, '@modelcontextprotocol/sdk/dist/esm/client', entry)).href);
  const [{ Client }, { StdioClientTransport }] = await Promise.all([sdk('index.js'), sdk('stdio.js')]);
  const client = new Client({ name: 'app-regression-android', version: '1.0.0' });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => systemEnv.test(key)));
  const transport = new StdioClientTransport({ command: process.execPath, args: [resolve(mcpModules, 'appium-mcp/dist/index.js')],
    env: { ...env, ANDROID_HOME: sdkRoot, JAVA_HOME: javaHome, AI_VISION_ENABLED: 'false' }, stderr: 'ignore' });
  const gate = createServer(socket => socket.destroy());
  const name = 'app-regression-android-' + createHash('sha256').update(serial).digest('hex').slice(0, 20);
  const address = process.platform === 'win32' ? '\\\\.\\pipe\\' + name : join(tmpdir(), name + '.sock');
  let created = false;
  async function call(name, args, timeout = 20000) {
    const reply = await client.callTool({ name, arguments: args }, undefined, { timeout });
    if (reply.isError) throw androidFailure(new Error(reply.content.filter(item => item.type === 'text').map(item => item.text).join('\n') || name));
    return reply.content;
  }
  async function text(name, args, timeout) {
    return (await call(name, args, timeout)).find(item => item.type === 'text')?.text ?? '';
  }
  async function close() {
    try {
      if (created) await text('appium_session_management', { action: 'delete' });
    } finally {
      try { await client.close(); } finally { if (gate.listening) await new Promise(done => gate.close(done)); }
    }
  }
  try {
    await new Promise((done, reject) => gate.once('error', reject).listen(address, done));
    const running = await adb('shell', 'pidof', 'io.appium.uiautomator2.server');
    if (running) throw androidBlocked('ANDROID_EXECUTOR_BUSY', '目标设备已有 UiAutomator2 会话，请在原任务结束后续跑。');
    const caps=androidCapabilities(serial);
    let helpers;
    if(process.env.PICO_ANDROID_HELPERS==='1'){
      onPhase('helpers');
      const install=async(item,replace)=>{
        const args=['-s',serial,'install','--no-incremental','-t',...(replace?['-r']:[]),'--user','current',item.path];
        try{
          const result=await exec(adbPath,args,{timeout:180000,windowsHide:true,maxBuffer:1024*1024});
          if(!/\bSuccess\b/i.test(result.stdout))throw Error(result.stderr+'\n'+result.stdout);
        }catch(e){
          const cause=e.killed?androidBlocked('ANDROID_INSTALL_TIMEOUT','等待安装确认超时。请保持解锁，确认手机上的安装提示。'):androidFailure(e);
          cause.message=item.label+' · '+cause.message;
          throw cause;
        }
      };
      helpers=await androidHelpers({modules:mcpModules,adb,install,onPhase});
      caps['appium:skipServerInstallation']=true;
      onPhase('session');
    }
    // Give the bundled drivers enough time for a cold Windows launch.
    await client.connect(transport, { timeout: 90000 });
    const selected = JSON.parse(await text('select_device', { platform: 'android', deviceUdid: serial }));
    if (selected.capabilities?.['appium:udid'] !== serial) throw androidBlocked('ANDROID_DEVICE_UNAVAILABLE', 'Appium 未选中目标设备。');
    await text('appium_session_management', { action: 'create', platform: 'android', capabilities: JSON.stringify(caps) }, 360000);
    created = true;
    return { adb, text, call, close,helpers };
  } catch (error) {
    await close().catch(()=>{});
    if (error.code === 'EADDRINUSE') throw androidBlocked('ANDROID_EXECUTOR_BUSY', '另一个本地任务正在使用目标 Android 设备。');
    if (error instanceof Blocked) throw error;
    if (/^ANDROID_HELPER_[A-Z_]+$/.test(error.code)) throw androidBlocked(error.code,error.message);
    throw androidFailure(error);
  }
}
