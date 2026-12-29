import { env } from "cloudflare:workers";
import type { Database, Settings } from "@/lib/server/context";
import { createContext } from "@/lib/server/http";
import { handleChange, handleRead } from "@/lib/server/router";

const context = (request: Request) => {
  const bindings = env as unknown as Settings & { DB: Database };
  return createContext(request, bindings.DB, bindings);
};

export const GET = (request: Request) => handleRead(request, context(request));
export const POST = (request: Request) => handleChange(request, context(request));
