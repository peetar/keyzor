/** Types and argument parsing shared by the KEYZOR MCP tools. */
import type { ResolvedCaller } from "@/lib/api/auth-helper";
import type { AgentScope } from "@/lib/oauth/config";
import type { FeatureLinkInput } from "@/lib/services/lifecycle-service";

export class ToolError extends Error {}

export interface ToolContext {
  caller: ResolvedCaller;
  baseUrl: string;
}

export type Args = Record<string, unknown>;

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  scope: AgentScope | null;
  readOnly: boolean;
  inputSchema: Record<string, unknown>;
  handler: (args: Args, ctx: ToolContext) => Promise<unknown>;
}

// ─── Argument helpers ───────────────────────────────────────────────────────

export function str(args: Args, key: string, required: true): string;
export function str(args: Args, key: string, required?: false): string | undefined;
export function str(args: Args, key: string, required = false): string | undefined {
  const v = args[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new ToolError(`'${key}' is required.`);
    return undefined;
  }
  if (typeof v !== "string") throw new ToolError(`'${key}' must be a string.`);
  return v;
}

export function linksArg(args: Args, key = "links"): FeatureLinkInput[] | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw new ToolError(`'${key}' must be an array.`);
  return v.map((item, i) => {
    if (!item || typeof item !== "object") throw new ToolError(`${key}[${i}] must be an object.`);
    const l = item as Record<string, unknown>;
    if (typeof l.label !== "string" || !l.label) throw new ToolError(`${key}[${i}].label is required.`);
    return {
      label: l.label,
      url: typeof l.url === "string" ? l.url : undefined,
      linkType: typeof l.linkType === "string" ? l.linkType : undefined,
      content: typeof l.content === "string" ? l.content : undefined,
      filename: typeof l.filename === "string" ? l.filename : undefined,
    };
  });
}
