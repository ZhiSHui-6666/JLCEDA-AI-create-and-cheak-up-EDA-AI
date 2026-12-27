import { workspace } from './workspace.mjs';
import { pathToFileURL } from "node:url";
import { checkRoutingCall, connectMcp } from "./mcp-http.mjs";
import { loadConfig, mcpPort } from "./local-mcp.mjs";

const normalizePath = value => value.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();

export function configConflict(target,config=loadConfig()){
  const keys=['projectId','documentId'].filter(k=>config[k]&&target?.[k]!==config[k]);
  return keys.length?'CONFIG_TARGET 活动目标和 config.local.json 固定的 '+keys.join(', ')+' 冲突。先核实目标与锁定配置，不反复切页。':undefined;
}
export async function connect(opts = {}) {
  const config = loadConfig();
  const port = opts.port == null ? mcpPort(process.env, config) : Number(opts.port);
  const bound = opts.fresh ? null : workspace.status()?.target;
  const selectedId = opts.sessionId ?? bound?.sessionId ?? process.env.LCEDA_SESSION_ID ?? config.sessionId;
  const selectedPath = opts.projectPath ?? config.projectPath;
  const mcp = opts.mcp ?? await connectMcp({ port });
  const sessions = await mcp.command("session.list", {});
  if (!Array.isArray(sessions)) throw new Error("session.list 缺少会话列表");
  const candidates = sessions.filter(session =>
    (!selectedId || session.sessionId === selectedId) &&
    (!selectedPath || (session.path && normalizePath(session.path) === normalizePath(selectedPath))));
  if (candidates.length !== 1 || !candidates[0].sessionId) {
    throw new Error("请在 EDA 打开目标工程，并通过 LCEDA_SESSION_ID 或 config.local.json 唯一指定现有会话");
  }
  const session = candidates[0];
  const exec = async (code, timeout = 60000, args) => {
    checkRoutingCall(code);
    return mcp.command("invoke", { session: session.sessionId, code, timeout, ...(args ? { args } : {}) }, timeout + 15000);
  };

  const requireDocument = async (kind, expected = {}) => {
    const target = await exec(`
const project = await eda.dmt_Project.getCurrentProjectInfo();
const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
if (!project || !doc) throw new Error("当前会话缺少工程或活动文档");
const kind = doc.documentType === EDMT_EditorDocumentType.SCHEMATIC_PAGE ? "schematic"
  : doc.documentType === EDMT_EditorDocumentType.PCB ? "pcb" : null;
const result = { projectId: project.uuid || project.projectUuid, documentId: doc.uuid, kind };
if (kind === "schematic") {
  const page = await eda.dmt_Schematic.getCurrentSchematicPageInfo();
  if (!page || page.uuid !== doc.uuid) throw new Error("活动原理图页身份不一致");
  const schematic = await eda.dmt_Schematic.getSchematicInfo(page.parentSchematicUuid);
  if (!schematic?.name || !page.name) throw new Error("缺少活动原理图名称或页名");
  result.schematicName = schematic.name;
  result.pageName = page.name;
}
return result;`);
    const conflict=configConflict(target,config);
    if(conflict)throw Error(conflict);
    const expectedProject = expected.projectId ?? config.projectId;
    const expectedDocument = expected.documentId ?? config.documentId;
    if (!target?.projectId || !target.documentId || !target.kind || (kind && target.kind !== kind) ||
        (expectedProject && target.projectId !== expectedProject) ||
        (expectedDocument && target.documentId !== expectedDocument)) {
      throw new Error("活动工程或文档与要求不符，请在 EDA 中切换到正确页面");
    }
    return target;
  };

  const waitConsistent = async (timeoutMs = 60000) => {
    const result = await exec("return await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: __CLI__.args.timeoutMs });", timeoutMs + 5000, { timeoutMs });
    if (result?.ok !== true || result.timeout === true) throw new Error("原理图画布一致性屏障未通过");
    return result;
  };
  const waitPersist = async (projectId, timeoutMs = 120000) => {
    const result = await exec("return await eda.sch_SourceDocument.waitForPersistReady(__CLI__.args);", timeoutMs + 5000, { projectId, timeoutMs });
    if (result?.ok !== true && result?.notApplicable !== true) throw new Error("原理图持久化屏障未通过");
    return result;
  };
  return { inlineReadback:true, session, server: mcp.server, exec, requireDocument, waitConsistent, waitPersist };
}

export function runMain(url, main) {
  if (!process.argv[1] || pathToFileURL(process.argv[1]).href !== url) return;
  main().then(code => { process.exitCode = code ?? 0; }).catch(error => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
