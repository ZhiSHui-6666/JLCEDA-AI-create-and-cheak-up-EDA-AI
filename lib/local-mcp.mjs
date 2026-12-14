import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function loadConfig() {
  try {
    return JSON.parse(readFileSync(new URL("../config.local.json", import.meta.url), "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw new Error("请检查 config.local.json 文件是否可读，且内容为有效的 JSON。");
  }
}

export function mcpPort(env = process.env, config = loadConfig()) {
  const port = Number(env.LCEDA_MCP_PORT ?? config.port ?? 3030);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("LCEDA_MCP_PORT 或配置端口必须为 1 到 65535 之间的整数。");
  }
  return port;
}

// Only the launcher creates a key. A disconnected client must not invent one.
export function localToken(port, { env = process.env, create = false, home = homedir() } = {}) {
  if (env.LCEDA_MCP_TOKEN) {
    if (!/^[\x21-\x7e]+$/.test(env.LCEDA_MCP_TOKEN)) {
      throw new Error("LCEDA_MCP_TOKEN 应使用不含空格的 ASCII 字符。");
    }
    return env.LCEDA_MCP_TOKEN;
  }
  const dir = join(home, ".cli-eda");
  const file = join(dir, "mcp-" + port + ".token");
  if (create) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      writeFileSync(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  let token;
  try {
    token = readFileSync(file, "utf8").trim();
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("请先双击 start-mcp-http.bat 启动本机 MCP 服务。");
    throw error;
  }
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("本机令牌文件损坏，请停止服务后移走该文件并重启启动器 " + file);
  return token;
}

export function serverOptions(env, port = mcpPort(env), home) {
  const token = localToken(port, { env, home, create: true });
  const exe = env.LCEDA_CLI_EXE || "lceda-pro.exe";
  return { exe, token, port, args: ["--mcp", "http", "--host", "127.0.0.1", "--port", String(port), "--token", token] };
}
