import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadAppiumToolchain } from './appium-toolchain.mjs';

const { mcpModules: modules, sdkRoot, javaHome } = await loadAppiumToolchain();
if (!modules) throw new Error('请配置 APPIUM_MCP_NODE_MODULES，指向本机已安装的 Appium MCP node_modules。');

if (sdkRoot) process.env.ANDROID_HOME = sdkRoot;
if (javaHome) process.env.JAVA_HOME = javaHome;
process.env.AI_VISION_ENABLED = 'false';
const entry = pathToFileURL(resolve(modules, 'appium-mcp/dist/server.js')).href;
const { default: createAppiumServer } = await import(entry);
const server = await createAppiumServer();
await server.start({
  transportType: 'httpStream',
  httpStream: { host: '127.0.0.1', port: 4331, endpoint: '/mcp' },
});
