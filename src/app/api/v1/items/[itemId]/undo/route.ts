import { handleWebRequest, requireWebItem } from "@/lib/api/kpp-web";
import { oneOf } from "@/lib/items/args";
import { str } from "@/lib/mcp/tool-helpers";
import { undoComplete } from "@/lib/services/item-service";

/** POST: undo a completion, with the `undo` value the complete endpoint returned. Session only. */
export async function POST(req: Request, context: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await context.params;
  return handleWebRequest(req, async ({ caller, actor, body }) => {
    const { id } = await requireWebItem(caller, itemId);
    const item = await undoComplete(
      id,
      {
        completedAt: str(body, "completedAt", true),
        status: oneOf(body, "status", ["open", "active"] as const) ?? "open",
        surfaceOn: str(body, "surfaceOn") ?? null,
        dueOn: str(body, "dueOn") ?? null,
      },
      actor
    );
    return { item: { id: item.id, title: item.title } };
  });
}
