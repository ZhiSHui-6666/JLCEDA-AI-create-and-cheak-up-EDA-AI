import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { connect } from "../lib/eda.mjs";
import { connectMcp } from "../lib/mcp-http.mjs";
import { assessPcb, padContains, straightPadPolygon } from "../tools/pcb-gate.mjs";
import { main as route } from "../tools/route-nets.mjs";
import { checkSchematic } from "../tools/sch-gate.mjs";
import { compareNetlist, readIntent } from "../tools/sch-net-verify.mjs";

const intentPath = fileURLToPath(new URL("../examples/net-intent.json", import.meta.url));
const intent = readIntent(intentPath);
const target = { projectId: "test-project", documentId: "test-page", kind: "schematic", schematicName: "Test", pageName: "Power" };

function editor({ missing = false, failedPersist = false, populated = true, wrongNet = false } = {}) {
  const wires = populated ? [{ id: "w-original", line: [20, 20, 30, 20], net: "" }] : [];
  const flags = populated ? [{ id: "f-original", x: 30, y: 20, net: "VIN" }] : [];
  const calls = [];
  const copyObjects = () => structuredClone({ wires, flags });
  const parts = [
    { des: "J1", bb: { x1: 320, y1: 260, x2: 450, y2: 550 }, pins: [
      { n: "1", x: 300, y: 300, s: "left" },
      { n: "2", x: 300, y: 400, s: "left" },
      { n: "3", x: 300, y: 500, s: "left" },
    ] },
    { des: "C1", bb: { x1: 510, y1: 260, x2: 580, y2: 450 }, pins: [
      { n: "1", x: 600, y: 300, s: "right" },
      { n: "2", x: 600, y: 400, s: "right" },
    ] },
  ];
  if (missing) parts[1].pins.pop();
  return {
    calls,
    async requireDocument() { return target; },
    async waitConsistent() { return { ok: true }; },
    async waitPersist() {
      if (failedPersist) throw new Error("persist failed");
      return { ok: true };
    },
    async exec(code, _timeout, args) {
      if (code.includes("sch_SourcePin.getGeometry")) return { parts, ...copyObjects(), polys: [], width: 1170, height: 825 };
      if (code.includes("sch_ManufactureData.getNetlistFile")) {
        return wrongNet ? { ...intent, "C1.1": "$1N54" } : intent;
      }
      if (code.includes("sch_Document.save")) { calls.push("save"); return true; }
      if (code.includes(".remove(")) {
        calls.push("remove");
        const list = code.includes("Wire.remove") ? wires : flags;
        list.splice(list.findIndex(item => item.id === args.primitiveId), 1);
        return { ok: true };
      }
      if (code.includes(".add(")) {
        const id = "w" + calls.length;
        calls.push("wire");
        wires.push({ id, line: args.line.flat(), net: "" });
        return { ok: true, value: { primitiveId: id } };
      }
      if (code.includes(".addNetFlag(")) {
        const id = "f" + calls.length;
        calls.push("flag");
        flags.push({ id, x: args.x, y: args.y, net: args.net });
        return { ok: true, value: { primitiveId: id } };
      }
      return copyObjects();
    },
  };
}

test("试排与 wipe 同时指定也不删除、不创建、不保存", async () => {
  const cli = editor();
  const result = await route({ cli, intentPath, topology: "perpin", wipe: true });
  assert.equal(result.ok, true);
  assert.equal(result.groups.length, 4);
  assert.deepEqual(cli.calls, []);
});

test("缺少引脚几何时在任何写入前失败", async () => {
  const cli = editor({ missing: true });
  await assert.rejects(route({ cli, intentPath, topology: "perpin", wipe: true, dryRun: false }), /C1\.2/);
  assert.deepEqual(cli.calls, []);
});

test("应用成功须完成样本、后续批次、保存与逐脚读回", async () => {
  const populated = editor();
  const unsafe = await route({ cli:populated, intentPath, topology:"perpin", wipe:true, dryRun:false });
  assert.equal(unsafe.mode,"plan-rejected");assert.deepEqual(populated.calls,[]);
  const cli = editor({populated:false});
  const result = await route({ cli, intentPath, topology: "perpin", dryRun: false });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.saved, true);
  assert.deepEqual(cli.calls, ["wire", "flag", "wire", "wire", "wire", "flag", "flag", "flag", "save"]);
});

test("持久化失败与网表不一致都不能报成功", async () => {
  for (const options of [{ failedPersist: true }, { wrongNet: true }]) {
    const cli = editor({ ...options, populated: false });
    const result = await route({ cli, intentPath, topology: "perpin", dryRun: false });
    assert.equal(result.ok, false);
    assert.equal(result.partialChanges, true);
    if (options.wrongNet) assert.equal(cli.calls.includes("save"), false);
  }
});

test("原理图缺标题栏采集不得给自动通过", async () => {
  const cli = { requireDocument: async () => target, waitConsistent: async () => {},
    exec: async () => ({ page: { id: target.documentId }, pages: [{ id: target.documentId, name: "Power" }] }) };
  await assert.rejects(checkSchematic(cli), /标题栏/);
});

test("矩形框与多段框阻挡出线时，整页布线先报告冲突，保留原导线", async () => {
  for(const shape of [{rects:[[292,560,400,320,0]]},{polys:[[292,240,692,240,692,560,292,560,292,240]]}]){
    const cli=editor(),exec=cli.exec;
    cli.exec=async(code,...args)=>{
      const data=await exec(code,...args);
      return code.includes("sch_SourcePin.getGeometry")?{...data,...shape}:data;
    };
    const result=await route({cli,intentPath,topology:"perpin",wipe:true,dryRun:false});
    assert.equal(result.mode,"plan-rejected");
    assert.ok(result.issues.some(s=>s.includes("FRAME-CROSS")));
    assert.deepEqual(cli.calls,[]);
  }
});

test("PCB 默认检查阻断连接错误，局部检查保留数量", () => {
  const drc = { clearance: 0, connection: 149, other: 0 };
  const geometry = { pads: 4, widths: [], rightAngles: [], non45: 0, stubs: [] };
  assert.equal(assessPcb(drc, geometry).verdict, "FAIL");
  assert.equal(assessPcb(drc, geometry, { partial: true }).verdict, "PCB-PARTIAL-CHECK-PASS");
  assert.equal(assessPcb(drc, geometry, { partial: true }).drc.connection, 149);
});

test("PCB 允许经声明且实际匹配的分层线宽", () => {
  const drc = { clearance: 0, connection: 0, other: 0 };
  const geometry = { pads: 2, rightAngles: [], non45: 0, stubs: [], widths: [
    { net: "USB_DP", layer: 1, width: 5 }, { net: "USB_DP", layer: 15, width: 4.97 },
  ] };
  assert.equal(assessPcb(drc, geometry).verdict, "FAIL");
  assert.equal(assessPcb(drc, geometry, { widths: { USB_DP: { 1: 5, 15: 4.97 } } }).verdict, "PCB-AUTO-PASS");
  assert.equal(assessPcb(drc, geometry, { widths: { USB_DP: { 1: 5, 15: 4.8 } } }).verdict, "FAIL");
});

test("逐脚核对拒绝改名、并网和意外连接", () => {
  assert.equal(compareNetlist(intent, intent).ok, true);
  assert.equal(compareNetlist(intent, { ...intent, "C1.1": "$1N54" }).ok, false);
  assert.equal(compareNetlist(intent, { ...intent, "C1.1": "GND" }).ok, false);
  assert.equal(compareNetlist(intent, { ...intent, "J1.3": "GND" }).ok, false);
});

test("多会话或错误目标均不自动打开工程", async () => {
  const methods = [];
  const mcp = { async command(name) {
    methods.push(name);
    return [{ sessionId: "one", path: "C:/projects/first.eprj3" }, { sessionId: "two" }];
  } };
  await assert.rejects(connect({ mcp, sessionId: "unknown" }), /会话/);
  const selected = await connect({ mcp, sessionId: "one", projectPath: "c:\\projects\\first.eprj3" });
  assert.equal(selected.session.sessionId, "one");
  assert.deepEqual(methods, ["session.list", "session.list"]);
});

test("MCP 协商复用会话头，检查官方命令信封", async () => {
  const methods = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    methods.push(body.method);
    assert.equal(url, "http://127.0.0.1:3030/mcp");
    if (body.method === "initialize") return Response.json({
      jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18" },
    }, { headers: { "mcp-session-id": "mock-id" } });
    assert.equal(options.headers["mcp-session-id"], "mock-id");
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    return Response.json({ jsonrpc: "2.0", id: body.id, result: {
      content: [{ type: "text", text: JSON.stringify({ ok: true, value: [{ sessionId: "mock-eda" }] }) }],
    } });
  };
  const mcp = await connectMcp({ port: 3030, token: "test-only", fetchImpl });
  assert.deepEqual(await mcp.command("session.list", {}), [{ sessionId: "mock-eda" }]);
  assert.deepEqual(methods, ["initialize", "notifications/initialized", "tools/call"]);
});
test("PCB stub detection recognizes a rotated USB polygon pad in absolute coordinates", () => {
  const polygon = straightPadPolygon([2252,2740,"L",2303,2740,2303,2752,2290,2764,2252,2764]);
  assert.equal(polygon.length, 5);
  assert.equal(straightPadPolygon([2252,2740,"L",2303,2740,"ARC",2303,2752,45]), null);
  const pad = { x: 2278, y: 2752, r: -90, polygon };
  assert.equal(padContains(pad, 2276, 2756), true);
  assert.equal(padContains(pad, 2252, 2756), true);
  assert.equal(padContains(pad, 2302, 2762), false);
  assert.equal(padContains(pad, 2246, 2756), false);
});
