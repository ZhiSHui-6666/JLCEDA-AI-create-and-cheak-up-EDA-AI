import {stackCode} from './stack-control.mjs';
import {importCode} from './pcb-sync.mjs';
import {workspace} from './workspace.mjs';
import {scopedInvoke,checkManagement} from './live-scope.mjs';
import {pageCode,copperCode} from './controlled.mjs';
import { localToken, mcpPort } from "./local-mcp.mjs";

// Catch the editor's built-in routing calls before dispatch. This is a
// workflow guard for direct calls, not a sandbox for untrusted JavaScript.
export function checkRoutingCall(code){
  if(typeof code!=='string')throw Error('invoke 缺少代码');
  if(code===pageCode||code===copperCode||code===importCode||code===stackCode)return;
  const normalized=code.replace(/\[\s*['"\x60](\w+)['"\x60]\s*\]/g,'.$1').replace(/\?\s*\./g,'.');
  if(/\b(?:deleteSchematicPage|deleteSchematic|removeSchematic|removePage|clearSchematicPage|clearAllPrimitives|deleteAllPrimitives|clearPage)\b/i.test(normalized)||
     /\bsch_(?:Source)?(?:Primitive\w+|Document)\s*\.\s*(?:clear\w*|removeAll\w*|deleteAll\w*|delete|remove)\b/i.test(normalized))
    throw Error('禁止删页、清页或批量替换。保留 UUID，按 sch-layout repair --only 定点修复，单件删除请在编辑器核对。');
  if(/\b(?:createSchematicPage|createPage|addPage|modifySchematicPageName|copySchematicPage)\b/.test(normalized))
    throw Error('禁止直接建替代页。分页请用 tools/sch-page.mjs list、ensure、batch 或 rename，保留已有页 UUID。');
  if(/\b(?:for|while)\s*\(|\.(?:map|forEach)\s*\(/.test(normalized)&&
    /\bupdateAttribute\s*\(\s*\{(?=[^{}]*\bkey\s*:\s*['"\x60](?:Name|Value|Designator|Manufacturer Part)['"\x60])(?=[^{}]*\bvalueVisible\s*:\s*false\b)/i.test(normalized))
    throw Error('禁止批量隐藏位号、实值或型号。先移动标注，再核对逐件显示检查。');
  if(/\bpcb_Primitive(?:Line|Via)\s*\.\s*(?:create|add)\b/.test(normalized))
    throw Error('禁止直接写线或过孔。先 survey、branch --state，再用 tools/pcb-commit.mjs 核对单分支。');
  if(/\bimportChanges\b/i.test(normalized))throw Error('使用 tools/pcb-sync.mjs 进行同板清点、差异同步和回读');
  if(/\b(?:setTheNumberOfCopperLayers|overwriteCurrentPhysicalStackingConfiguration|overwriteCurrentRuleConfiguration|savePhysicalStackingConfiguration)\b/i.test(normalized))
    throw Error('层数、物理叠层和板厂规则使用 tools/design.mjs stack 逐项回读');
  checkManagement(normalized);
  code=normalized;
  if(/\bsch_(?:Source)?PrimitiveWire\s*\.\s*(?:remove|delete|removePinWires)\b/.test(code))
    throw Error('禁止直接清除导线，用 --replace-id 对单组原位修改');
  if(/\bpcb_Primitive(?:Line|Via|Arc|Pour|Fill)\s*(?:\.\s*(?:delete|remove|clear)\b|\[\s*['"](?:delete|remove|clear)['"])/i.test(code)||
     /\b(?:removeAllTracks|clearAllTracks|deleteAllTracks|removeAllRatlines)\b/i.test(code))
    throw Error('通用桥接禁止直接删线、孔、铜区。先做局部差异检查，保留原件，按批准范围在编辑器内替换。');
  if(/\b(?:autoRouting|startAutoRouting|importAutoRouteJsonFile|importAutoRouteSesFile)\b/.test(code))
    throw Error('默认禁止整板自动布线及整板布线结果导入。通用桥接仅支持逐网规划和核验，不会凭布局确认或配置文字解锁。');
}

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
    protocolVersion, capabilities: {}, clientInfo: { name: "cli-eda", version: "4.4.1" },
  });
  if (!init?.protocolVersion) throw new Error("MCP 初始化响应缺少协议版本");
  protocolVersion = init.protocolVersion;
  await rpc("notifications/initialized", {}, 10000, true);

  async function command(path, input, timeout) {
    if(path==='invoke'){
      checkRoutingCall(input?.code);
      input=scopedInvoke(input,workspace.status());
    }else if(path!=='session.list'||!input||Object.keys(input).length){
      throw Error('SCOPE-BLOCKED 桥接仅允许会话列表和核验后的活动文档操作');
    }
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
