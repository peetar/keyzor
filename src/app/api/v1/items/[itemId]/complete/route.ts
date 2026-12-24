import { handleWebRequest, requireWebItem } from "@/lib/api/kpp-web";
import { completeItem, getClock } from "@/lib/services/item-service";

/** POST: finish an item from its KPP's web page. Session only. Returns what undo needs. */
export async function POST(req: Request, context: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await context.params;
  return handleWebRequest(req, async ({ caller, actor }) => {
    const { id } = await requireWebItem(caller, itemId);
    const { item, outcome, openSteps, undo } = await completeItem(id, actor, await getClock(caller.userId));
    return {
      outcome,
      title: item.title,
      completedBy: item.completedBy,
      nextOn: outcome === "rolled_forward" ? (item.surfaceOn ?? item.dueOn) : null,
      openSteps: openSteps.length,
      undo,
    };
  });
}
