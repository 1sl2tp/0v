// STAGING ONLY: patch the one exact CHAT E6 dispatcher, never a second writer.
// The existing v4 0v client ids and tickets remain compatible; v8 is a reserved
// random shared-intent namespace. Neither a browser role nor a caller-chosen
// verified_claims payload may execute this owner directly.
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
export const sharedKey=()=>"0v:"+randomUUID().replace(/^(.{14})4/,(_,prefix)=>prefix+"8");
export function buildAdmissionSQL(sourceDir){
 const read=(name,expected)=>{
  const b=readFileSync(sourceDir+"/docs/proposed-sql/"+name);
  assert.equal(createHash("sha1").update("blob "+b.length+"\0").update(b).digest("hex"),expected,"CHAT owner source drift");
  return b.toString();
 };
 const phase1=read("MEDIA_SEND_PRODUCTION_PHASE1_PRIVATE_FOUNDATION.sql","88ae9c31a93e68f243d6ebd68029c9b3c44212d3");
 const phase2=read("MEDIA_SEND_PRODUCTION_PHASE2_CORE_OWNER.sql","c1b6ecb6ce5a1495c379ca73e29d80c76419be67");
 // Reuse existing reserve's complete input validation; issue does not reserve
 // a ticket or call any canonical message/asset writer.
 const reserve=phase1.slice(phase1.indexOf("CREATE FUNCTION v21_private.reserve_0v_media_e6("));
 const start=reserve.indexOf(" IF p_client_id IS NULL"),end=reserve.indexOf(" SELECT version INTO STRICT av");
 assert(start>0&&end>start);
 const validate=reserve.slice(start,end);
 const from=phase2.indexOf("CREATE FUNCTION public.v21_media_owner_e6("),to=phase2.indexOf("$owner_e6$;",from);
 assert(from>0&&to>from);
 let dispatcher=phase2.slice(from,to+"$owner_e6$;".length);
 const replace=(a,b)=>{assert.equal(dispatcher.split(a).length,2,"exact owner patch anchor");dispatcher=dispatcher.replace(a,()=>b)};
 replace("CREATE FUNCTION public.v21_media_owner_e6(","CREATE OR REPLACE FUNCTION public.v21_media_owner_e6(");
 replace(" t v21_private.media_0v_ticket_e5%rowtype;"," t v21_private.media_0v_ticket_e5%rowtype;\n ad v21_private.media_0v_shared_intent%rowtype;\n has_ad boolean; shared boolean; av integer; cv integer; target uuid; transferred boolean;\n a jsonb; ord bigint; aid uuid; seen uuid[] := '{}';");
 // Preserve the original service-only RPC and its request-context restoration.
 // Put all shared operations behind the same authority, revision and key lock.
 replace(" ELSIF p_action='prepare' THEN\n  IF p_proof IS NOT NULL OR p_path IS NOT NULL THEN RAISE EXCEPTION 'media_owner_fields'; END IF;\n  result:=v21_private.reserve_0v_media_e6(p_room,p_client_id,p_body,p_manifest);\n ELSE",` ELSE
  -- All versions serialize on the same actor/client key at this dispatcher.
  PERFORM pg_advisory_xact_lock(hashtextextended('0v-media:'||s.account_id::text||':'||p_client_id,0));
  -- Revalidate after a potentially blocking lock, including JWT/session expiry.
  SELECT * INTO STRICT s FROM v21_private.resolve_0v_media_admin(p_room);
  SELECT version INTO STRICT av FROM public.v21_accounts WHERE id=s.account_id;
  SELECT version INTO STRICT cv FROM public.v21_accounts WHERE id=s.contact_id;
  shared := substring(p_client_id from 18 for 1)='8';
  SELECT * INTO ad FROM v21_private.media_0v_shared_intent
   WHERE actor=s.account_id AND client_id=p_client_id FOR UPDATE;
  has_ad:=FOUND;
  IF has_ad AND (ad.room,ad.contact,ad.actor_version,ad.contact_version,ad.auth_user) IS DISTINCT FROM
    (p_room,s.contact_id,av,cv,auth.uid()) THEN RAISE EXCEPTION 'shared_revision_denied' USING ERRCODE='42501'; END IF;
  IF p_action='issue_intent' THEN
   IF NOT shared OR p_proof IS NOT NULL OR p_path IS NOT NULL THEN RAISE EXCEPTION 'shared_fields' USING ERRCODE='42501'; END IF;
`+validate+`
   -- Exact manifest shape, not a content-derived id.
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_manifest) j WHERE
    (SELECT count(*) FROM jsonb_object_keys(j))<>9 OR NOT (j ?& array['id','kind','storage_key','mime_type','size_bytes','content_hash','width_px','height_px','sort_index']))
   THEN RAISE EXCEPTION 'shared_manifest_fields' USING ERRCODE='42501'; END IF;
   IF has_ad THEN
    IF (ad.issuer,ad.holder,ad.body,ad.manifest) IS DISTINCT FROM (s.auth_session_id,s.auth_session_id,p_body,p_manifest)
       OR ad.claimed OR ad.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'shared_issue_conflict' USING ERRCODE='42501'; END IF;
   ELSE
    IF EXISTS(SELECT 1 FROM v21_private.media_0v_ticket_e5 x WHERE x.actor=s.account_id AND x.client_id=p_client_id)
       OR EXISTS(SELECT 1 FROM public.v21_messages m WHERE m.sender_account_id=s.account_id AND m.client_id=p_client_id)
    THEN RAISE EXCEPTION 'shared_existing_key' USING ERRCODE='42501'; END IF;
    INSERT INTO v21_private.media_0v_shared_intent(actor,client_id,room,contact,actor_version,contact_version,auth_user,issuer,holder,body,manifest,expires_at)
     VALUES(s.account_id,p_client_id,p_room,s.contact_id,av,cv,auth.uid(),s.auth_session_id,s.auth_session_id,p_body,p_manifest,clock_timestamp()+interval '15 minutes');
   END IF;
   result:=jsonb_build_object('client_id',p_client_id);
  ELSIF p_action='handoff_intent' THEN
   IF NOT shared OR p_proof IS NOT NULL OR p_path IS NOT NULL OR p_body IS NOT NULL OR jsonb_typeof(p_manifest) IS DISTINCT FROM 'object'
   THEN RAISE EXCEPTION 'shared_fields' USING ERRCODE='42501'; END IF;
   IF (SELECT count(*) FROM jsonb_object_keys(p_manifest))<>1 OR coalesce(p_manifest->>'target_session','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   THEN RAISE EXCEPTION 'shared_target_fields' USING ERRCODE='42501'; END IF;
   target:=(p_manifest->>'target_session')::uuid; transferred:=false;
   IF has_ad AND NOT ad.claimed AND ad.expires_at>clock_timestamp() AND ad.issuer=s.auth_session_id AND target<>s.auth_session_id
      AND ad.holder IN (s.auth_session_id,target)
      AND NOT EXISTS(SELECT 1 FROM v21_private.media_0v_ticket_e5 x WHERE x.actor=s.account_id AND x.client_id=p_client_id)
   THEN
    PERFORM 1 FROM auth.sessions x WHERE x.id=target AND x.user_id=auth.uid() AND x.aal::text='aal2' AND (x.not_after IS NULL OR x.not_after>clock_timestamp()) FOR SHARE;
    IF FOUND THEN
     -- The target row lock may have waited past expiry; recheck both live sessions.
     SELECT * INTO STRICT s FROM v21_private.resolve_0v_media_admin(p_room);
     IF ad.expires_at<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM auth.sessions x WHERE x.id=target AND x.user_id=auth.uid() AND x.aal::text='aal2' AND (x.not_after IS NULL OR x.not_after>clock_timestamp()))
     THEN RAISE EXCEPTION 'shared_target_expired' USING ERRCODE='42501'; END IF;
     UPDATE v21_private.media_0v_shared_intent SET holder=target WHERE actor=s.account_id AND client_id=p_client_id AND holder=s.auth_session_id;
     transferred:=true;
    END IF;
   END IF;
   result:=jsonb_build_object('transferred',transferred);
  ELSIF p_action='prepare' THEN
   IF p_proof IS NOT NULL OR p_path IS NOT NULL THEN RAISE EXCEPTION 'media_owner_fields'; END IF;
   IF shared OR has_ad THEN
    IF NOT has_ad OR ad.holder IS DISTINCT FROM s.auth_session_id OR (ad.body,ad.manifest) IS DISTINCT FROM (p_body,p_manifest)
      OR (NOT ad.claimed AND ad.expires_at<=clock_timestamp()) THEN RAISE EXCEPTION 'shared_prepare_denied' USING ERRCODE='42501'; END IF;
    UPDATE v21_private.media_0v_shared_intent SET claimed=true WHERE actor=s.account_id AND client_id=p_client_id AND NOT claimed;
   END IF;
   -- Atomic claim + the ORIGINAL reserve function. Any failure rolls both back.
   result:=v21_private.reserve_0v_media_e6(p_room,p_client_id,p_body,p_manifest);
  ELSE
   IF (shared OR has_ad) AND (NOT has_ad OR NOT ad.claimed OR ad.holder IS DISTINCT FROM s.auth_session_id) THEN
    RAISE EXCEPTION 'shared_ticket_denied' USING ERRCODE='42501';
   END IF;`);
 replace(" END IF;\n PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);","  END IF;\n END IF;\n PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);");
 return `-- TEST ONLY. Requires the local runner sentinel; do not apply on a hosted project.
DO $$ BEGIN
 IF current_setting('v0.fixture_actual_owner',true) IS DISTINCT FROM '1' OR current_database()<>'postgres'
 THEN RAISE EXCEPTION 'isolated owner fixture required'; END IF;
END $$;
CREATE TABLE v21_private.media_0v_shared_intent(
 actor uuid NOT NULL,client_id text NOT NULL CHECK(client_id ~ '^0v:[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$'),
 room uuid NOT NULL,contact uuid NOT NULL,actor_version int NOT NULL,contact_version int NOT NULL,
 auth_user uuid NOT NULL,issuer uuid NOT NULL,holder uuid NOT NULL,body text NOT NULL,manifest jsonb NOT NULL,
 expires_at timestamptz NOT NULL,claimed boolean NOT NULL DEFAULT false,PRIMARY KEY(actor,client_id)
);
ALTER TABLE v21_private.media_0v_shared_intent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON v21_private.media_0v_shared_intent FROM PUBLIC,anon,authenticated,service_role;
`+dispatcher+`
REVOKE ALL ON FUNCTION public.v21_media_owner_e6(text,jsonb,uuid,text,text,jsonb,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.v21_media_owner_e6(text,jsonb,uuid,text,text,jsonb,jsonb,text) TO service_role;
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.v21_media_owner_e6(text,jsonb,uuid,text,text,jsonb,jsonb,text)','EXECUTE')
 OR has_function_privilege('anon','public.v21_media_owner_e6(text,jsonb,uuid,text,text,jsonb,jsonb,text)','EXECUTE')
 OR has_function_privilege('service_role','v21_private.media_assets_send_core_e5(uuid,uuid,text,text,jsonb,boolean)','EXECUTE')
 OR has_table_privilege('service_role','v21_private.media_0v_shared_intent','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'shared_owner_acl'; END IF;
END $$;
`;
}
