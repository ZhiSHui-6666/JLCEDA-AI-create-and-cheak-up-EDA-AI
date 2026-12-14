import { localToken, mcpPort } from "./local-mcp.mjs";

const endpoint = "http://127.0.0.1";

export async function connectMcp({ port = mcpPort(), token, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("MCP 端口无效");
  token ??= localToken(port);
  if (!token) throw new Error("请设置 LCEDA_MCP_TOKEN");
  let sessionId;
  let protocolVersion = "2025-06-18";
  let id = 0;

  async function rpc(method, params, timeout = 10000, notification = false) {
    const requestId = notification ? undefined : ++id;
    const response = await fetchImpl(endpoint + ":" + port + "/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer " + token,
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
        "mcp-protocol-version": protocolVersion,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params }),
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw new Error("MCP HTTP " + response.status + " (" + method + ")");
    sessionId = response.headers.get("mcp-session-id") || sessionId;
    if (notification) return;
    const body = await response.text();
    const frames = body.trimStart().startsWith("{") ? [body] : body.split(/\r?\n/)
      .filter(line => line.startsWith("data:")).map(line => line.slice(5).trim());
    for (const frame of frames) {
      let message;
      try { message = JSON.parse(frame); } catch { continue; }
      if (message.id !== requestId) continue;
      if (message.error) throw new Error(message.error.message || "MCP 请求失败");
      return message.result;
    }
    throw new Error("MCP 未返回匹配的 JSON-RPC 响应");
  }

  const init = await rpc("initialize", {
    protocolVersion, capabilities: {}, clientInfo: { name: "cli-eda", version: "0.1.0" },
  });
  if (!init?.protocolVersion) throw new Error("MCP 初始化响应缺少协议版本");
  protocolVersion = init.protocolVersion;
  await rpc("notifications/initialized", {}, 10000, true);

  async function command(path, input, timeout) {
    const result = await rpc("tools/call", {
      name: "lceda-pro.call", arguments: { path, input },
    }, timeout);
    const content = result?.content?.filter(item => item.type === "text").map(item => item.text).join("");
    if (result?.isError) throw new Error(content || "MCP 工具执行失败");
    const envelope = result?.structuredContent ?? JSON.parse(content || "null");
    if (envelope?.ok !== true) throw new Error(envelope?.error?.message || path + " 未确认成功");
    if (Object.hasOwn(envelope, "value")) return envelope.value;
    if (Object.hasOwn(envelope, "data")) return envelope.data;
    throw new Error(path + " 响应缺少结果");
  }

  return { server: init.serverInfo, command };
}
