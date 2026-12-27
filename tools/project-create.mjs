#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {connect,runMain} from '../lib/eda.mjs';
import {loadConfig} from '../lib/local-mcp.mjs';
import {identityCode} from '../lib/live-scope.mjs';
import {workspace} from '../lib/workspace.mjs';
import {createProject} from '../lib/project-flow.mjs';

runMain(import.meta.url,async()=>{
  const {values:v}=parseArgs({options:{name:{type:'string'},session:{type:'string'},team:{type:'string'},
    folder:{type:'string'},apply:{type:'boolean'}}});
  if(!v.name)throw Error('project-create.mjs --name 新工程名 [--session 空闲会话] [--team 团队UUID] [--folder 目录UUID] [--apply]');
  const cli=await connect({sessionId:v.session,fresh:true});
  console.log(JSON.stringify(await createProject(cli,workspace,identityCode,v,loadConfig()),null,2));
});
