BEGIN READ ONLY;
SET LOCAL statement_timeout = '4s';
SET LOCAL lock_timeout = '300ms';
SET LOCAL TIME ZONE 'Asia/Shanghai';
WITH ev AS (
 SELECT created_at,created_at::date AS d,session_id,visit_id,event_id,url_path,referrer_domain,
        event_type,fcp,ttfb,lcp
 FROM website_event WHERE website_id=:'website_id'::uuid AND hostname=:'app_host'
 AND created_at >= current_date-93 AND created_at<current_date
), pv AS (
 SELECT *,CASE WHEN url_path IN ('/','/dashboard','/tasks','/tasks/new','/login','/my-schedule','/register','/availability','/registration','/groups','/notifications','/members','/graph','/assistant','/ai-connect','/mcp') THEN url_path
 WHEN url_path ~ '^/(tasks|groups|members)/([0-9]+|:id)$' THEN '/'||split_part(url_path,'/',2)||'/:id' ELSE '/other' END AS page
 FROM ev WHERE event_type=1
), visits AS (
 SELECT days,pv.*,lag(page) OVER w AS previous,row_number() OVER w AS pos,
        row_number() OVER (PARTITION BY days,visit_id ORDER BY created_at DESC,event_id DESC) AS rev
 FROM pv JOIN (VALUES(7),(30)) span(days) ON d>=current_date-days WHERE visit_id IS NOT NULL
 WINDOW w AS (PARTITION BY days,visit_id ORDER BY created_at,event_id)
), dimensions AS (
 SELECT days,tag,label,count(*) AS n FROM (
 SELECT days,'source' AS tag,CASE WHEN coalesce(referrer_domain,'')='' THEN '直接或未知'
 WHEN lower(referrer_domain)=:'app_host' THEN '站内'
 WHEN lower(referrer_domain) ~ '(^|\.)(baidu\.com|bing\.com|google\.(com|cn|com.hk)|sogou\.com|so\.com|duckduckgo\.com)$' THEN '搜索引擎'
 ELSE '外部网站' END AS label FROM visits WHERE pos=1
 UNION ALL SELECT days,'entry',page FROM visits WHERE pos=1
 UNION ALL SELECT days,'exit',page FROM visits WHERE rev=1
 UNION ALL SELECT days,'path',previous||'>'||page FROM visits WHERE previous IS NOT NULL AND previous<>page
 UNION ALL SELECT days,tag,label FROM visits v LEFT JOIN session s ON s.session_id=v.session_id AND s.website_id=:'website_id'::uuid
 CROSS JOIN LATERAL (VALUES
 ('device',CASE lower(s.device) WHEN 'desktop' THEN '电脑' WHEN 'mobile' THEN '手机' WHEN 'tablet' THEN '平板' ELSE '其他或未知' END),
 ('browser',CASE WHEN lower(s.browser) IN ('safari','chrome','edge','firefox','wechat','opera','mobile safari','weixin','chrome mobile') THEN lower(s.browser) ELSE '其他或未知' END),
 ('os',CASE WHEN lower(s.os) IN ('ios','android','mac os','macos','windows','linux','chrome os','ipad os') THEN lower(s.os) ELSE '其他或未知' END)) dims(tag,label) WHERE pos=1
 ) grouped GROUP BY days,tag,label
), daily AS (SELECT d,count(*) AS n FROM pv GROUP BY d),
depth AS (SELECT days,count(*) AS views,count(*) FILTER(WHERE pos=1) AS visits,count(*) FILTER(WHERE pos=1 AND rev=1) AS single FROM visits GROUP BY days),
perf AS (SELECT days,count(fcp) AS samples,percentile_cont(0.75) WITHIN GROUP(ORDER BY fcp) AS fcp75,
 percentile_cont(0.75) WITHIN GROUP(ORDER BY lcp) AS lcp75,percentile_cont(0.75) WITHIN GROUP(ORDER BY ttfb) AS ttfb75
 FROM ev JOIN (VALUES(7),(30)) span(days) ON d>=current_date-days GROUP BY days)
SELECT json_build_object('through',current_date-1,
 'daily',(SELECT coalesce(json_agg(json_build_array(d,n) ORDER BY d),'[]') FROM daily),
 'depth',(SELECT coalesce(json_object_agg(days,row_to_json(x)),'{}') FROM depth x),
 'perf',(SELECT coalesce(json_object_agg(days,row_to_json(x)),'{}') FROM perf x),
 'groups',(SELECT coalesce(json_agg(json_build_array(days,tag,label,n) ORDER BY n DESC,label),'[]') FROM dimensions WHERE tag<>'path' OR n>=3));
COMMIT;
