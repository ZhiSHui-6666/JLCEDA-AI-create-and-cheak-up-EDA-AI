import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { localToken, mcpPort, serverOptions } from '../lib/local-mcp.mjs';

test('Windows 双击启动失败时保留错误提示，等待按键后才退出', {
  skip: process.platform !== 'win32', timeout: 12000,
}, async () => {
  const cmd = spawn('cmd.exe', ['/d', '/c', 'start-mcp-http.bat'], {
    cwd: new URL('../', import.meta.url), windowsHide: true,
    env: { ...process.env, LCEDA_MCP_PORT: '0' },
  });
  const closed = once(cmd, 'close');
  let output = '';
  for (const stream of [cmd.stdout, cmd.stderr]) {
    stream.setEncoding('utf8').on('data', chunk => { output += chunk; });
  }
  try {
    for (let i = 0; i < 100 && cmd.exitCode === null && !output.includes('请按任意键'); i++) await delay(50);
    await delay(250);
    assert.match(output, /启动失败/);
    assert.match(output, /请按任意键/);
    assert.equal(cmd.exitCode, null);
  } finally {
    if (cmd.exitCode === null) cmd.stdin.end('x\r\n');
  }
  assert.equal((await closed)[0], 1);
});

test('仅启动器创建本机令牌，跨终端复用，按端口隔离', t => {
  const home = mkdtempSync(join(tmpdir(), 'cli-eda-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const opts = { home, env: {} };
  assert.throws(() => localToken(3030, opts), /start-mcp-http\.bat/);
  assert.equal(existsSync(join(home, '.cli-eda')), false);
  const first = serverOptions({}, 3030, home);
  assert.match(first.token, /^[a-f0-9]{64}$/);
  assert.equal(first.token, localToken(3030, opts));
  assert.equal(serverOptions({}, 3030, home).token, first.token);
  assert.notEqual(serverOptions({}, 3031, home).token, first.token);
  assert.equal(serverOptions({ LCEDA_MCP_TOKEN: 'test-only' }, 3030, home).token, 'test-only');
  assert.equal(first.token, localToken(3030, opts));
});

test('端口优先级为环境变量、本地配置、默认值', () => {
  assert.equal(mcpPort({}, {}), 3030);
  assert.equal(mcpPort({}, { port: 3031 }), 3031);
  assert.equal(mcpPort({ LCEDA_MCP_PORT: '3032' }, { port: 3031 }), 3032);
});

test('令牌格式或端口无效时不启动服务', () => {
  assert.throws(() => serverOptions({ LCEDA_MCP_TOKEN: 'bad token' }), /LCEDA_MCP_TOKEN/);
  for (const port of ['0', '65536', '3.5', 'not-a-port']) {
    assert.throws(() => serverOptions({ LCEDA_MCP_TOKEN: 'test-only', LCEDA_MCP_PORT: port }), /LCEDA_MCP_PORT/);
  }
});

test('启动参数限定本机地址，兼容自定义端口与带空格的路径', () => {
  const defaults = serverOptions({ LCEDA_MCP_TOKEN: 'test-only' }, mcpPort({}, {}));
  assert.equal(defaults.port, 3030);
  assert.equal(defaults.exe, 'lceda-pro.exe');
  const env = { LCEDA_MCP_TOKEN: 'test-only&sample', LCEDA_MCP_PORT: '3031', LCEDA_CLI_EXE: 'C:/Example App/lceda-pro.exe' };
  const { exe, args } = serverOptions(env);
  assert.equal(exe, env.LCEDA_CLI_EXE);
  assert.deepEqual(args, ['--mcp', 'http', '--host', '127.0.0.1', '--port', '3031', '--token', env.LCEDA_MCP_TOKEN]);
});
