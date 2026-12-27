BEGIN READ ONLY;
SET LOCAL statement_timeout = '4s';
SET LOCAL lock_timeout = '300ms';
SET LOCAL TIME ZONE 'Asia/Shanghai';
WITH events AS (
 SELECT DISTINCT actor_user_id AS uid, created_at::date AS d FROM audit_logs
 WHERE actor_user_id IS NOT NULL AND created_at<=now()
), firsts AS (
 SELECT uid,min(d) AS first_day FROM events GROUP BY uid
), cohorts AS (
 SELECT lag, count(f.uid) AS eligible, count(e.uid) AS retained
 FROM (VALUES (1),(7),(30)) AS offsets(lag)
 LEFT JOIN firsts f ON f.first_day >= current_date-60 AND f.first_day+lag<current_date
 LEFT JOIN events e ON e.uid=f.uid AND e.d=f.first_day+lag GROUP BY lag
), windows AS (SELECT n,current_date-(n-1) AS start FROM (VALUES (7),(30)) w(n)),
rounds AS (
 SELECT w.n, count(*) AS launched,
 count(*) FILTER (WHERE outcome='completed') AS done,
 count(*) FILTER (WHERE outcome IS NULL AND deadline<now()) AS overdue,
 count(*) FILTER (WHERE outcome='completed' AND deadline IS NOT NULL) AS due,
 count(*) FILTER (WHERE outcome='completed' AND ended_at<=deadline) AS ontime,
 round(avg(extract(epoch from ended_at-created_at)/3600) FILTER (WHERE outcome='completed'),1) AS hours
 FROM windows w JOIN task_rounds r ON r.created_at>=w.start AND r.created_at<=now()
 WHERE kind='assigned' AND (outcome IS NULL OR outcome='completed') GROUP BY w.n
), reviews AS (
 SELECT w.n,count(*) AS submitted,
 count(*) FILTER (WHERE version=1 AND status IN ('approved','returned')) AS decided,
 count(*) FILTER (WHERE version=1 AND status='approved') AS passed,
 round(avg(extract(epoch from s.reviewed_at-s.created_at)/3600) FILTER (WHERE s.status IN ('approved','returned')),1) AS wait
 FROM windows w JOIN task_submissions s ON s.created_at>=w.start AND s.created_at<=now() GROUP BY w.n
), tasks AS (
 SELECT w.n, coalesce(launched,0) AS launched,coalesce(done,0) AS done,coalesce(overdue,0) AS overdue,coalesce(due,0) AS due,coalesce(ontime,0) AS ontime,
 hours,coalesce(submitted,0) AS submitted,coalesce(decided,0) AS decided,coalesce(passed,0) AS passed,wait
 FROM windows w LEFT JOIN rounds USING(n) LEFT JOIN reviews USING(n)
)
SELECT json_build_object('date',current_date,
 'active',(SELECT json_build_array(count(distinct uid) FILTER (WHERE d=current_date),count(distinct uid) FILTER (WHERE d>=current_date-6),count(distinct uid) FILTER (WHERE d>=current_date-29)) FROM events),
 'retention',(SELECT json_agg(json_build_array(lag,eligible,retained) ORDER BY lag) FROM cohorts),
 'tasks',(SELECT json_object_agg(n,row_to_json(t)) FROM tasks t),
 'actions',(SELECT coalesce(json_agg(json_build_array(d,a,n)),'[]') FROM
  (SELECT created_at::date AS d,action AS a,count(*) AS n FROM audit_logs
   WHERE created_at>=current_date-29 AND created_at<=now() AND action IN ('task.published','task.claimed','task.submitted','task.approved','task.completed','task.reopened','task.cancelled','task.returned')
   GROUP BY 1,2) x));
COMMIT;
