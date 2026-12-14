import { readFileSync } from "node:fs";
import { connect, runMain } from "../lib/eda.mjs";

export function readIntent(path) {
  const intent = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  if (!intent || typeof intent !== "object" || Array.isArray(intent) || !Object.keys(intent).length ||
      Object.entries(intent).some(([pin, net]) => !/^[^.]+\.[^.]+$/.test(pin) ||
        (net !== null && (typeof net !== "string" || !net.trim() || net.trim() !== net || net.startsWith("$"))))) {
    throw new Error("引脚意图须为 { 位号.脚号: 网络名或 null }，null 表示显式 NC");
  }
  return intent;
}

export async function readNetlist(cli) {
  const actual = await cli.exec(`
const file = await eda.sch_ManufactureData.getNetlistFile();
if (!file) throw new Error("原理图网表未生成");
const { components } = JSON.parse(await file.text());
if (!components || typeof components !== "object") throw new Error("网表缺少 components");
const out = Object.create(null);
for (const component of Object.values(components)) {
  const designator = component.props?.Designator;
  if (!designator || !component.pinInfoMap) continue;
  for (const [pin, info] of Object.entries(component.pinInfoMap)) {
    const key = designator + "." + pin;
    if (Object.hasOwn(out, key)) throw new Error("网表引脚重复: " + key);
    out[key] = info?.net || null;
  }
}
return out;`);
  if (!actual || !Object.keys(actual).length) throw new Error("原理图网表没有可比对的引脚");
  return actual;
}

export function compareNetlist(intent, actual) {
  const mismatch = [];
  const ncWithoutNetlistEntry = [];
  for (const [pin, expected] of Object.entries(intent)) {
    if (expected === null && !Object.hasOwn(actual, pin)) {
      ncWithoutNetlistEntry.push(pin);
      continue;
    }
    if (!Object.hasOwn(actual, pin) || actual[pin] !== expected) {
      mismatch.push({ pin, expected, actual: actual[pin] ?? null, missing: !Object.hasOwn(actual, pin) });
    }
  }
  for (const [pin, actualNet] of Object.entries(actual)) {
    if (!Object.hasOwn(intent, pin) && actualNet !== null) mismatch.push({ pin, unexpected: true, actual: actualNet });
  }
  return { ok: mismatch.length === 0, mismatch, ncWithoutNetlistEntry,
    intendedPins: Object.keys(intent).length, actualPins: Object.keys(actual).length };
}

runMain(import.meta.url, async () => {
  const input = process.argv[2];
  if (!input) throw new Error("用法: node tools/sch-net-verify.mjs <intent.json>");
  const intent = readIntent(input);
  const cli = await connect();
  const target = await cli.requireDocument("schematic");
  await cli.waitConsistent();
  const result = compareNetlist(intent, await readNetlist(cli));
  await cli.requireDocument("schematic", target);
  console.log(JSON.stringify({ target, ...result }, null, 2));
  return result.ok ? 0 : 1;
});
