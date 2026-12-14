import { connect, runMain } from "../lib/eda.mjs";

runMain(import.meta.url, async () => {
  const [keyword, libraryUuid] = process.argv.slice(2);
  if (!keyword?.trim()) throw new Error('用法: node tools/parts-search.mjs "<关键词>" [库 UUID]');
  const cli = await connect();
  const raw = await cli.exec(`
const { keyword, libraryUuid } = __CLI__.args;
return await eda.lib_Device.search(keyword, libraryUuid || undefined);`, 60000, { keyword, libraryUuid });
  if (!Array.isArray(raw)) throw new Error("器件库响应缺失");
  const candidates = raw.filter(item => item.libraryUuid && item.uuid);
  console.log(JSON.stringify({ keyword, procurement: "unverified",
    total: raw.length, missingIdentity: raw.length - candidates.length, candidates }, null, 2));
});
