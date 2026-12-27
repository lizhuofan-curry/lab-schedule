-- Only available to the authenticated board owner. Never query message tables.
BEGIN READ ONLY;
SET LOCAL statement_timeout='4s';
SET LOCAL lock_timeout='300ms';
SET LOCAL TIME ZONE 'Asia/Shanghai';
WITH recent AS (
 SELECT id,student_id,usage_date,started_at,model,purpose,detail,outcome,http_status,duration_ms,total_tokens,
        prompt_tokens,completion_tokens,cached_tokens
 FROM assistant_model_calls
 WHERE usage_date BETWEEN current_date-29 AND current_date AND started_at<=now()
), quota AS (
 SELECT student_id,usage_date,model_calls,total_tokens
 FROM assistant_daily_usage
 WHERE usage_date BETWEEN current_date-29 AND current_date AND model_calls>0
), people AS (
 SELECT id, name FROM students WHERE id IN (SELECT student_id FROM recent UNION SELECT student_id FROM quota)
)
SELECT json_build_object('date',current_date,
 'members', (SELECT coalesce(json_agg(json_build_array(id,name) ORDER BY id),'[]') FROM people),
 'calls', (SELECT coalesce(json_agg(json_build_array(student_id,usage_date,
     to_char(started_at,'YYYY-MM-DD HH24:MI:SS'),model,purpose,detail,outcome,http_status,duration_ms,total_tokens,
     prompt_tokens,completion_tokens,cached_tokens)
     ORDER BY started_at DESC,id DESC),'[]') FROM recent),
 'quota', (SELECT coalesce(json_agg(json_build_array(student_id,usage_date,model_calls,total_tokens)
     ORDER BY usage_date DESC,student_id),'[]') FROM quota));
COMMIT;
