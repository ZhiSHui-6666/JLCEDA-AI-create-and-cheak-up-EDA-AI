import {outputPath,workspace} from '../lib/workspace.mjs';
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {exportPage} from '../lib/sch-page.mjs';
import { connect, runMain } from "../lib/eda.mjs";

runMain(import.meta.url, async () => {
  const png = process.argv.includes("--png");
  const output=outputPath(process.argv.slice(2).find(arg=>arg!=='--png')??
    'Projects/'+(workspace.status()?.name??'design')+'/output/schematic.'+(png?'png':'svg'));
  const cli = await connect();
  const target = await cli.requireDocument("schematic");
  await cli.waitConsistent();
  const content = !png?await exportPage(cli,target):await cli.exec(`
const file = __CLI__.args.png
  ? await eda.sch_ManufactureData.getPngFile("schematic")
  : await eda.sch_ManufactureData.getSvgFile("schematic");
if (!file || !file.size) throw new Error("原理图导出文件为空");
if (!__CLI__.args.png) return await file.text();
return await new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});`, 60000, { png });
  await cli.requireDocument("schematic", target);
  if (typeof content !== "string" || !content.length) throw new Error("原理图导出内容为空");
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, png ? Buffer.from(content, "base64") : content, { flag: "wx" });
  console.log(output);
});
