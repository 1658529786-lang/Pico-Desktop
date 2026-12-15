import { runtimeDirectory } from './runtime-paths.mjs';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function loadAppiumToolchain() {
  let local = {};
  const rt = runtimeDirectory();
  const component = name => rt && existsSync(join(rt, name)) ? join(rt, name) : undefined;
  if (!process.env.PICO_RUNTIME_DIR && process.env.LOCALAPPDATA) {
    const file = join(process.env.LOCALAPPDATA, 'Codex', 'app-regression', 'android-tools.json');
    try {
      local = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT' && !rt && !process.env.APPIUM_MCP_NODE_MODULES) throw error;
    }
  }
  return {
    mcpModules: process.env.APPIUM_MCP_NODE_MODULES || component('node_modules') || local?.mcpModules,
    sdkRoot: process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || component('android') || local?.sdkRoot,
    javaHome: process.env.JAVA_HOME || component('jdk') || local?.javaHome,
  };
}
