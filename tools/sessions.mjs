import { connectMcp } from "../lib/mcp-http.mjs";
import { runMain } from "../lib/eda.mjs";

runMain(import.meta.url, async () => {
  const client = await connectMcp();
  const sessions = await client.command("session.list", {});
  if (!Array.isArray(sessions)) throw new Error("session.list 缺少会话列表");
  console.log(JSON.stringify(sessions.map(({ sessionId, title, path }) => ({ sessionId, title, path })), null, 2));
});
