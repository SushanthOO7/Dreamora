import { readFile } from "node:fs/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import * as z from "zod/v4";
import { validateOutput, planOutput } from "./mcp-schemas.js";
import { getComfyObjectInfoSnapshot } from "@dreamora/shared";
const configArg=process.argv.indexOf("--config");
const configPath=configArg>=0?process.argv[configArg+1]:new URL("../../../examples/mcp/cursor.json",import.meta.url);
if(!configPath)throw Error("--config requires a JSON config path");
const config=z.object({mcpServers:z.record(z.string(),z.object({url:z.url(),headers:z.record(z.string(),z.string()).optional()}))}).parse(JSON.parse(await readFile(configPath,"utf8")));
const entry=config.mcpServers.dreamora;if(!entry)throw Error("Config must contain mcpServers.dreamora");
const headers={...entry.headers,...(process.env.MCP_BEARER_TOKEN?{Authorization:`Bearer ${process.env.MCP_BEARER_TOKEN}`}:{})};
const client=new Client({name:"dreamora-config-smoke",version:"1.0.0"},{versionNegotiation:{mode:"auto"}});
try{
  await client.connect(new StreamableHTTPClientTransport(new URL(entry.url),{requestInit:{headers}}));
  const {tools}=await client.listTools();const names=tools.map(t=>t.name);
  for(const name of ["plan_workflow","validate_workflow","list_available_nodes","search_prompt_memory"])if(!names.includes(name))throw Error(`Missing ${name}`);
  console.log(`Connected ${entry.url}; tools: ${names.join(", ")}`);
  const info=getComfyObjectInfoSnapshot();const namesSpec=info.CheckpointLoaderSimple.input.required!.ckpt_name[0];
  const dag={checkpoint:{class_type:"CheckpointLoaderSimple",inputs:{ckpt_name:Array.isArray(namesSpec)?namesSpec[0]:""}},latent:{class_type:"EmptyLatentImage",inputs:{width:1024,height:1024,batch_size:1}},decode:{class_type:"VAEDecode",inputs:{samples:["latent",0],vae:["checkpoint",2]}},save:{class_type:"SaveImage",inputs:{images:["decode",0],filename_prefix:"mcp-smoke"}}};
  const valid=await client.callTool({name:"validate_workflow",arguments:{dag}});
  if(valid.isError||validateOutput.parse(valid.structuredContent).valid!==true)throw Error(`Valid fixture rejected: ${JSON.stringify(valid.content)}`);
  const invalid=await client.callTool({name:"validate_workflow",arguments:{dag:{bad:{class_type:"NotAComfyNode",inputs:{}}}}});
  if(validateOutput.parse(invalid.structuredContent).valid!==false)throw Error("Invalid fixture accepted");
  const plan=await client.callTool({name:"plan_workflow",arguments:{intent:"a studio photograph of a silver cat",mode:"image"}});
  if(plan.isError||planOutput.parse(plan.structuredContent).finalValid!==true)throw Error(`Planning failed: ${JSON.stringify(plan.content)}`);
  console.log("Validated valid/invalid DAGs; planned validated workflow; modern MCP connection verified.");
}finally{await client.close();}
