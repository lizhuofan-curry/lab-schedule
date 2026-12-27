ALTER TABLE "assistant_action_drafts"
  DROP CONSTRAINT "assistant_draft_kind_check",
  ADD CONSTRAINT "assistant_draft_kind_check" CHECK ("kind" IN
  ('create_task', 'create_work', 'mark_notifications_read', 'submit_result', 'approve_result', 'return_result'));
