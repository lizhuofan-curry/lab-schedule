import "server-only";
import { sqlClient } from "@/db";

// Only ephemeral drafts are disposable. Saved chats still need their receipts.
// Keep each sweep bounded and skip rows in the middle of a confirmation.
export async function purgeTemporaryDrafts(): Promise<number> {
  const rows = await sqlClient`
    DELETE FROM assistant_action_drafts
    WHERE id IN (
      SELECT id FROM assistant_action_drafts
      WHERE expires_at <= now() AND summary @> '{"ephemeral":true}'::jsonb
      ORDER BY expires_at, id LIMIT 100 FOR UPDATE SKIP LOCKED
    )
    RETURNING id
  `;
  return rows.length;
}
