BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SET LOCAL TIME ZONE 'Asia/Shanghai';
COPY (
 WITH events AS (
    SELECT created_at::date AS day, url_path
    FROM website_event
    WHERE website_id=:'website_id'::uuid AND event_type=1
      AND hostname=:'app_host' AND created_at<=now()
 ), dates AS (
    SELECT current_date-i AS day FROM generate_series(0,30) i
    WHERE current_date-i >= (SELECT min(day) FROM events)
 ), pages AS (
    SELECT day,CASE
      WHEN url_path IN ('/','/dashboard','/tasks','/tasks/new','/login','/my-schedule','/register','/availability','/registration','/groups','/notifications','/members','/graph','/assistant','/ai-connect','/mcp') THEN url_path
      WHEN url_path ~ '^/(tasks|groups|members)/([0-9]+|:id)$' THEN '/'||split_part(url_path,'/',2)||'/:id'
      ELSE '/other' END AS label
    FROM events WHERE day>=current_date-30
 )
 SELECT to_char(d.day,'YYYY-MM-DD') AS date,'web' AS platform,
        coalesce(label,'@day') AS path, count(label) AS count
 FROM dates d LEFT JOIN pages p ON p.day=d.day
 GROUP BY d.day,label ORDER BY d.day,label
) TO STDOUT WITH CSV HEADER;
COMMIT;
