import { handleWebRequest, HttpError, requireWebItem } from "@/lib/api/kpp-web";
import { itemChangesFrom } from "@/lib/items/args";
import { getClock, updateItem } from "@/lib/services/item-service";

/**
 * PATCH: edit an item from its KPP's web page. Session only. Only the fields sent
 * change. Replacing notes needs `loaded_at`, the item's updatedAt when the form
 * opened, so a note an agent added meanwhile isn't lost.
 */
export async function PATCH(req: Request, context: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await context.params;
  return handleWebRequest(req, async ({ caller, actor, body }) => {
    const item = await requireWebItem(caller, itemId);
    const changes = itemChangesFrom(body);
    if (changes.notes !== undefined && body.loaded_at !== item.updatedAt.toISOString()) {
      throw new HttpError(409, "This item changed after you opened it. Copy your notes, close this, and open it again.");
    }
    const updated = await updateItem(item, changes, actor, await getClock(caller.userId));
    return { item: { id: updated.id, title: updated.title } };
  });
}
