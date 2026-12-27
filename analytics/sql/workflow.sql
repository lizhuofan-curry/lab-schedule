BEGIN READ ONLY;
SET LOCAL statement_timeout='4s';
SET LOCAL lock_timeout='300ms';
SET LOCAL TIME ZONE 'Asia/Shanghai';
WITH rounds AS (
 SELECT r.id,days,r.outcome,
 EXISTS (SELECT 1 FROM task_events e WHERE e.round_id=r.id AND e.action='claimed') AS claimed,
 EXISTS (SELECT 1 FROM task_submissions s WHERE s.round_id=r.id) AS submitted,
 EXISTS (SELECT 1 FROM task_submissions s WHERE s.round_id=r.id AND s.status='approved') AS approved
 FROM task_rounds r JOIN (VALUES(7),(30)) span(days) ON r.created_at>=current_date-(days-1)
 WHERE r.kind='assigned' AND (r.outcome IS NULL OR r.outcome='completed') AND r.created_at<=now()
), funnel AS (
 SELECT days,count(*) AS total,count(*) FILTER (WHERE claimed) AS claims,
 count(*) FILTER (WHERE claimed AND submitted) AS submits,
 count(*) FILTER (WHERE claimed AND approved) AS approves,
 count(*) FILTER (WHERE claimed AND approved AND outcome='completed') AS completes FROM rounds GROUP BY days
), grants AS (
 SELECT kind,count(*) AS n FROM wechat_reminders
 WHERE created_at>=now()-interval '7 days' AND kind IN ('assignment','delivery','review','deadline') GROUP BY kind
)
SELECT json_build_object('funnel',(SELECT coalesce(json_object_agg(days,row_to_json(x)),'{}') FROM funnel x),
 'pending',(SELECT coalesce(json_object_agg(kind,n),'{}') FROM grants));
COMMIT;
