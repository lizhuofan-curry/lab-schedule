BEGIN READ ONLY;
SET LOCAL statement_timeout = '4s';
SET LOCAL lock_timeout = '300ms';
SET LOCAL TIME ZONE 'Asia/Shanghai';
WITH e AS (
 SELECT created_at::date AS day,extract(hour from created_at)::int AS hour,
        session_id,visit_id,event_type,event_name
 FROM website_event
 WHERE website_id=:'website_id'::uuid AND hostname=:'app_host'
   AND created_at >= current_date-29 AND created_at <= now() AND event_type IN (1,2)
), pv AS (SELECT * FROM e WHERE event_type=1),
daily AS (SELECT day,count(distinct session_id) AS visitors,count(distinct visit_id) AS visits,count(*) AS views FROM pv GROUP BY day),
hours AS (SELECT day,hour,count(*) AS n FROM pv GROUP BY day,hour),
clicks AS (SELECT day,event_name,count(*) AS n FROM e WHERE event_type=2 AND event_name IN
 ('nav_dashboard','nav_my-schedule','nav_availability','nav_members','nav_groups','nav_tasks','nav_graph','nav_registration','nav_assistant','nav_ai-connect','nav_notifications','graph_settings','task_create') GROUP BY day,event_name)
SELECT json_build_object(
 'date',current_date,'active',(SELECT json_build_array(count(distinct session_id) FILTER (WHERE day=current_date),count(distinct session_id) FILTER (WHERE day>=current_date-6),count(distinct session_id)) FROM pv),
 'visits',(SELECT json_build_array(count(distinct visit_id) FILTER (WHERE day>=current_date-6),count(distinct visit_id)) FROM pv),
 'daily',(SELECT coalesce(json_agg(json_build_array(day,visitors,visits,views) ORDER BY day),'[]') FROM daily),
 'hourly',(SELECT coalesce(json_agg(json_build_array(day,hour,n)),'[]') FROM hours),
 'clicks',(SELECT coalesce(json_agg(json_build_array(day,event_name,n)),'[]') FROM clicks)
);
COMMIT;
