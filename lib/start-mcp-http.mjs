import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { mcpPort, serverOptions } from "./local-mcp.mjs";
import { connectMcp } from "./mcp-http.mjs";

const host = "127.0.0.1";

// Never send the token to a pre-existing listener or try to stop it.
function checkPort(port) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", err => {
      const reason = err.code === "EADDRINUSE" ? "已被占用" : "不可用（" + err.code + "）";
      reject(new Error("端口 " + port + " " + reason + "。请先关闭旧的 MCP 启动窗口，或在 config.local.json 中另设 port。"));
    });
    probe.listen(port, host, () => probe.close(resolve));
  });
}

async function checkConnection(port, token, signal) {
  for (let i = 0; i < 60; i++) {
    await delay(400, undefined, { signal });
    let client;
    try {
      client = await connectMcp({ port, token });
    } catch (error) {
      if (error.cause?.code === "ECONNREFUSED") continue;
      throw new Error("MCP 握手失败，请检查 EDA 版本和令牌设置。");
    }
    const sessions = await client.command("session.list", {});
    if (!Array.isArray(sessions)) throw new Error("未能取得 EDA 会话列表。");
    return sessions.filter(s => s.sessionId && (!s.status || s.status === "alive")).length;
  }
  throw new Error("等待 MCP 服务启动超时，请检查嘉立创 EDA 专业版是否支持 --mcp http。");
}

async function main() {
  if (Number(process.versions.node.split(".")[0]) < 20) throw new Error("请安装 Node.js 20 或更新版本。");
  const port = mcpPort();
  await checkPort(port);
  const { exe, args, token } = serverOptions(process.env, port);
  const url = "http://" + host + ":" + port + "/mcp";
  console.log("[正在启动] " + url);
  const child = spawn(exe, args, { shell: false, stdio: "ignore" });
  const abort = new AbortController();
  let stopping = false;
  const stop = () => {
    stopping = true;
    abort.abort();
    if (child.pid && child.exitCode === null && !child.killed) child.kill();
  };
  const done = new Promise((resolve, reject) => {
    child.once("error", () => reject(new Error("无法启动 lceda-pro.exe，请检查 PATH 或 LCEDA_CLI_EXE。")));
    child.once("exit", code => {
      if (stopping) resolve();
      else reject(new Error("EDA 服务进程已退出（" + code + "），请检查 CLI 路径、版本及端口。"));
    });
  });
  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) process.once(signal, stop);
  process.once("exit", stop);
  process.stdin.on("data", chunk => {
    if (chunk.toString().trim().toLowerCase() === "q") stop();
  });
  try {
    const count = await Promise.race([done, checkConnection(port, token, abort.signal)]);
    if (!stopping) {
      console.log("[已连接] MCP HTTP  " + url);
      console.log(count ? "[EDA] 检测到 " + count + " 个会话。" : "[EDA] 暂无会话，请打开嘉立创 EDA 专业版和目标工程。");
      console.log("请保持这个窗口开启。关闭窗口或输入 Q 后回车，即可停止本次启动的服务。");
      await done;
    }
    console.log("[已停止] 本次 MCP 服务已退出。");
  } catch (error) {
    if (!stopping) throw error;
  } finally {
    process.stdin.pause();
    stop();
  }
}

main().catch(error => {
  console.error("[启动失败] " + error.message);
  process.exitCode = 1;
});
