import { createMcpHandler } from "@modelcontextprotocol/server";
import { hostHeaderValidation,originValidation,toNodeHandler } from "@modelcontextprotocol/node";
import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { createDreamoraMcpServer } from "./mcp.js";
import type { DreamoraMcpServices } from "./mcp-services.js";
export type McpHttpOptions={bearerToken?:string;allowedHosts?:string[];allowedOrigins?:string[];toolTimeoutMs?:number};
export async function registerMcpRoutes(app:FastifyInstance,services:DreamoraMcpServices,options:McpHttpOptions={}):Promise<void>{
  const bytes=1024*1024;
  const handler=createMcpHandler(()=>createDreamoraMcpServer(services,options.toolTimeoutMs),{maxRequestBodySize:bytes});
  const node=toNodeHandler(handler,{maxRequestBodySize:bytes,onerror:error=>app.log.error(error)});
  const hostGuard=hostHeaderValidation(options.allowedHosts??["localhost","127.0.0.1","[::1]"]);
  const originGuard=originValidation(options.allowedOrigins??["localhost","127.0.0.1","[::1]"]);
  await app.register(async scoped=>{
    scoped.addHook("onRequest",async(request,reply)=>{
      if(!hostGuard(request.raw,reply.raw)||!originGuard(request.raw,reply.raw)){reply.hijack();return;}
      if(options.bearerToken){const supplied=Buffer.from(request.headers.authorization??"");const expected=Buffer.from(`Bearer ${options.bearerToken}`);if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected)){reply.header("www-authenticate","Bearer realm=\"dreamora-mcp\"");return reply.code(401).send({error:"A valid MCP bearer token is required."});}}
      if(request.method==="POST"&&!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"]??""))return reply.code(415).send({error:"MCP POST requires Content-Type: application/json"});
    });
    scoped.all("/api/mcp",{bodyLimit:bytes},async(request,reply)=>{reply.hijack();await node(request.raw,reply.raw,request.body);});
  });
  app.addHook("onClose",async()=>{await handler.close();});
}
