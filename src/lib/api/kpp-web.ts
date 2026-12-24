/**
 * Shared by the KPP page's item endpoints. Signed-in browser sessions only:
 * agents use the MCP tools, so there's no second agent API to secure.
 */
import { NextResponse } from "next/server";
import { getCallerAttribution, resolveCaller, type ResolvedCaller } from "@/lib/api/auth-helper";
import { authorizeProjectAction } from "@/lib/api/project-access";
import { ToolError, type Args } from "@/lib/mcp/tool-helpers";
import { getItem, ItemError, type ItemActor, type ItemRow } from "@/lib/services/item-service";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export interface WebContext {
  caller: ResolvedCaller;
  actor: ItemActor;
  body: Args;
}

/** Signs the caller in, parses the body, and turns errors into JSON the page can show. */
export async function handleWebRequest(req: Request, run: (ctx: WebContext) => Promise<unknown>): Promise<NextResponse> {
  try {
    // Without agentTokens, any Authorization header is refused.
    const caller = await resolveCaller(req);
    if (!caller) throw new HttpError(401, "Sign in required.");
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "The request body must be a JSON object.");
    return NextResponse.json({ ok: true, data: await run({ caller, actor: getCallerAttribution(caller), body }) });
  } catch (e) {
    if (e instanceof HttpError) return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
    if (e instanceof ItemError || e instanceof ToolError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: 400 });
    }
    console.error("KPP request failed:", e);
    return NextResponse.json({ ok: false, error: "Something went wrong. Try again." }, { status: 500 });
  }
}

export async function requireWebKpp(caller: ResolvedCaller, ref: string) {
  const access = await authorizeProjectAction(caller, ref, "features:write");
  if (!access.ok) throw new HttpError(access.status, access.error);
  if (access.project.type !== "kpp") throw new HttpError(400, "This is a software project, not a KPP.");
  return access.project;
}

/** Missing and off-limits items get the same answer, so ids can't be probed. */
export async function requireWebItem(caller: ResolvedCaller, id: string): Promise<ItemRow> {
  const item = await getItem(id);
  const access = item && (await authorizeProjectAction(caller, item.projectId, "features:write"));
  if (!item || !access || !access.ok) throw new HttpError(404, "Item not found.");
  return item;
}
