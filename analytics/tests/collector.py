"""Execute the real queries against disposable fixtures in one pg_temp session."""

import csv
import io
import json
import os
import subprocess
from pathlib import Path

container = os.environ["RESTORE_TEST_CONTAINER"]
command = [
    "docker",
    "exec",
    "-i",
    container,
    "psql",
    "-XAtq",
    "-U",
    "schedule",
    "-d",
    "schedule_test",
    "-v",
    "ON_ERROR_STOP=1",
    "-v",
    "website_id=00000000-0000-0000-0000-000000000011",
    "-v",
    "app_host=example.test",
]
fixtures = (
    """
 SET TIME ZONE 'Asia/Shanghai';
 SET search_path TO pg_temp;
 CREATE TEMP TABLE website_event (website_id uuid default '00000000-0000-0000-0000-000000000011',event_id serial,created_at timestamptz default now(),hostname text default 'example.test',url_path text,event_type int,event_name text,session_id int,visit_id int,referrer_domain text,fcp int,ttfb int,lcp int);
 CREATE TEMP TABLE session(website_id uuid,session_id int,device text,browser text,os text);
 INSERT INTO website_event(created_at,url_path,event_type,session_id,visit_id,event_name) VALUES
 (now()-interval '2 days','/assistant',1,7,10,null),(now()-interval '2 days','/tasks/192',1,7,10,null),(now()-interval '2 days','/members/123',1,7,10,null),(now(),'/ai-connect',1,7,11,null),(now(),'/mcp',1,8,12,null),(now(),'/tasks',2,8,12,'nav_tasks');
 INSERT INTO website_event(hostname,url_path,event_type) VALUES('example.invalid','/dashboard',1);
 CREATE TEMP TABLE students(id bigint primary key,name text);
 INSERT INTO students VALUES(5,'sample A'),(6,'sample B');
 CREATE TEMP TABLE assistant_daily_usage(student_id bigint,usage_date date,model_calls int,total_tokens int);
 INSERT INTO assistant_daily_usage VALUES(5,current_date-1,3,800);
 """
    + Path("../web/drizzle/0020_assistant_model_calls.sql").read_text()
    + """
 INSERT INTO assistant_model_calls (student_id,started_at,usage_date,model,purpose,detail,outcome,http_status,duration_ms,total_tokens) VALUES
 (5,now(),current_date,'sample','chat',false,'ok',200,288,96),(6,now()-interval '31 days',current_date-31,'ancient','chat',false,'ok',200,5,1);
 """
    + Path("../web/drizzle/0021_assistant_token_breakdown.sql").read_text()
    + """
 INSERT INTO assistant_model_calls (student_id,started_at,usage_date,model,purpose,detail,outcome,http_status,duration_ms,total_tokens)
 VALUES (6,now(),current_date,'sample','selector',true,'rate_limit',429,14,null);
 INSERT INTO assistant_model_calls (student_id,started_at,usage_date,model,purpose,detail,outcome,http_status,duration_ms,total_tokens,prompt_tokens,completion_tokens,cached_tokens)
 VALUES (5,now(),current_date,'split','chat',true,'ok',200,11,50,40,10,0);
 DO $$ BEGIN
   UPDATE assistant_model_calls SET cached_tokens = 41 WHERE model='split';
   RAISE EXCEPTION 'cache overflow accepted';
 EXCEPTION WHEN check_violation THEN NULL; END $$;

 CREATE TEMP TABLE audit_logs(actor_user_id int,created_at timestamptz,action text);
 CREATE TEMP TABLE task_rounds(id int,kind text,outcome text,created_at timestamptz,deadline timestamptz,ended_at timestamptz);
 CREATE TEMP TABLE task_events(round_id int,action text);
 CREATE TEMP TABLE task_submissions(round_id int,status text,version int,created_at timestamptz,reviewed_at timestamptz);
 CREATE TEMP TABLE wechat_reminders(kind text,created_at timestamptz);
"""
)
names = ["umami", "traffic", "audience", "ai", "activity", "workflow"]
queries = [Path("sql", name + ".sql").read_text() for name in names]
assert all("BEGIN READ ONLY;" in sql for sql in queries)
separator = "\\echo end_of_result\n"
sql = fixtures + separator.join(queries)
output = subprocess.check_output(command, input=sql, text=True, timeout=20)
raw, *rows = output.split("end_of_result\n")
pages = list(csv.DictReader(io.StringIO(raw)))
t, a, ai, activity, workflow = map(json.loads, rows)
assert activity["active"] == [0, 0, 0] and workflow["pending"] == {}
assert {r["path"]: int(r["count"]) for r in pages} == {
    "/ai-connect": 1,
    "/assistant": 1,
    "/mcp": 1,
    "/tasks/:id": 1,
    "/members/:id": 1,
    "@day": 0,
}
assert (
    t["visits"] == [3, 3]
    and t["active"] == [2, 2, 2]
    and sum(r[3] for r in t["daily"]) == 5
    and t["clicks"][0][2] == 1
)
assert a["daily"][0][1] == 3 and a["depth"]["7"]["visits"] == 1
assert (
    set(ai) == {"calls", "members", "quota", "date"}
    and len(ai["calls"]) == 3
    and ai["calls"][0][9:] == [50, 40, 10, 0]
    and ai["calls"][1][4:] == ["selector", True, "rate_limit", 429, 14, None, None, None, None]
    and ai["calls"][2][9:] == [96, None, None, None]
    and ai["quota"][0][-2:] == [3, 800]
)
assert all(len(r) == 13 for r in ai["calls"])
print(
    "Web PV/UV/sessions, synthetic SQL snapshots, quotas separate, HTTP failures and missing tokens OK"
)
