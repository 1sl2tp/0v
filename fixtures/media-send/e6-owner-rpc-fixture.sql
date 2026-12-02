-- E3j: disposable CI PostgreSQL owner RPC contract; never apply to production.
do $$ begin if current_database() <> 'forward_fixture_ci' then raise exception 'fixture database required'; end if; end $$;
create role e6_fixture_rpc_service nologin;
create role e6_fixture_untrusted nologin;
create table media_batch_fixture.e6_scope(actor text,room text,contact text not null,actor_version int not null,contact_version int not null,primary key(actor,room));
create table media_batch_fixture.e6_session(session_id text primary key,actor text not null,auth_user text not null,aal text not null,not_after timestamptz not null);
create table media_batch_fixture.e6_fence(actor text,client_id text,room text not null,contact text not null,actor_version int not null,contact_version int not null,primary key(actor,client_id),foreign key(actor,client_id) references media_batch_fixture.intent_admission(actor,client_id));
create table media_batch_fixture.e6_object(storage_key text primary key,object_id text not null,object_version text not null,auth_user text not null);
-- One dispatcher with the same action/argument contract as the existing E6 RPC.
-- Test-only service role. Claims are supplied by the fixture Auth adapter; not real Supabase Auth.
create function media_batch_fixture.v21_media_owner_e6(p_action text,p_verified_claims jsonb,p_room uuid,p_client_id text,p_body text default null,p_manifest jsonb default null,p_proof jsonb default null,p_path text default null)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare ad media_batch_fixture.intent_admission; s media_batch_fixture.e6_session; target media_batch_fixture.e6_session; r media_batch_fixture.e6_scope; f media_batch_fixture.e6_fence; t media_batch_fixture.e6_ticket; o media_batch_fixture.e6_object;
 k uuid; a jsonb; z jsonb; i int; items jsonb:='[]'; event jsonb; ack jsonb; mid uuid; done boolean; proof jsonb; keypath text;
begin
 if current_setting('role',true) is distinct from 'e6_fixture_rpc_service' or jsonb_typeof(p_verified_claims) is distinct from 'object'
 or p_verified_claims->>'role' is distinct from 'authenticated' or p_verified_claims->>'aal' is distinct from 'aal2'
 or p_verified_claims->>'is_anonymous' is distinct from 'false' or coalesce(p_verified_claims->>'exp','') !~ '^[0-9]{1,12}$'
 then raise exception 'owner_denied' using errcode='42501'; end if;
 if (p_verified_claims->>'exp')::numeric<=extract(epoch from clock_timestamp()) then raise exception 'owner_expired' using errcode='42501'; end if;
 select * into s from media_batch_fixture.e6_session where session_id=p_verified_claims->>'session_id' and auth_user=p_verified_claims->>'sub' and aal='aal2' and not_after>clock_timestamp() for share;
 if not found then raise exception 'owner_session_denied' using errcode='42501'; end if;
 select * into r from media_batch_fixture.e6_scope where actor=s.actor and room=p_room::text for share;
 if not found then raise exception 'owner_scope_denied' using errcode='42501'; end if;
 perform 1 from media_batch_fixture.membership where actor=s.actor and session_id=s.session_id and room=r.room and allowed for share;
 if not found then raise exception 'owner_membership_denied' using errcode='42501'; end if;
 if p_action='scope' then
  if p_client_id is not null or p_body is not null or p_manifest is not null or p_proof is not null or p_path is not null then raise exception 'owner_fields' using errcode='42501'; end if;
  return jsonb_build_object('account',s.actor,'session',s.session_id,'contact',r.contact);
 end if;
 if p_client_id is null or p_client_id !~ '^0v:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'owner_client' using errcode='42501'; end if;
 k:=substring(p_client_id from 4)::uuid;
 perform pg_advisory_xact_lock(hashtextextended('batch:'||s.actor||':'||k::text,0));
 -- The lock may have waited past either expiry; do not admit a stale caller.
 if s.not_after<=clock_timestamp() or (p_verified_claims->>'exp')::numeric<=extract(epoch from clock_timestamp()) then raise exception 'owner_expired_after_lock' using errcode='42501'; end if;
 if p_action in ('issue_intent','prepare') then
  if p_proof is not null or p_path is not null or p_body is null or char_length(p_body)>8000 or p_body<>btrim(p_body) or jsonb_typeof(p_manifest) is distinct from 'array' then raise exception 'owner_fields' using errcode='42501'; end if;
  if jsonb_array_length(p_manifest) not between 1 and 8 then raise exception 'owner_manifest' using errcode='42501'; end if;
  for i in 0..jsonb_array_length(p_manifest)-1 loop
   a:=p_manifest->i;
   if jsonb_typeof(a) is distinct from 'object' or (select count(*) from jsonb_object_keys(a))<>9 or not (a ?& array['id','kind','storage_key','mime_type','size_bytes','content_hash','width_px','height_px','sort_index']) or coalesce(a->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or a->>'kind' is distinct from 'image' or a->>'storage_key' is distinct from s.actor||'/'||r.room||'/'||(a->>'id') or coalesce(a->>'mime_type','') not in ('image/png','image/jpeg')
    or coalesce(a->>'content_hash','') !~ '^[a-f0-9]{64}$' or coalesce(a->>'size_bytes','') !~ '^[0-9]{1,8}$' or coalesce(a->>'width_px','') !~ '^[0-9]{1,4}$' or coalesce(a->>'height_px','') !~ '^[0-9]{1,4}$'
    or jsonb_typeof(a->'size_bytes') is distinct from 'number' or jsonb_typeof(a->'width_px') is distinct from 'number' or jsonb_typeof(a->'height_px') is distinct from 'number' or a->'sort_index' is distinct from to_jsonb(i) then raise exception 'owner_manifest' using errcode='42501'; end if;
   if (a->>'size_bytes')::bigint not between 1 and 15728640 or (a->>'width_px')::int not between 1 and 4096 or (a->>'height_px')::int not between 1 and 4096 or (a->>'width_px')::bigint*(a->>'height_px')::bigint>4000000 or (select count(*) from jsonb_array_elements(p_manifest) j where j->>'id'=a->>'id')<>1 then raise exception 'owner_manifest' using errcode='42501'; end if;
  end loop;
 elsif p_body is not null or (p_action<>'handoff_intent' and p_manifest is not null) then raise exception 'owner_fields' using errcode='42501'; end if;
 if p_action='issue_intent' then
  -- Exact issue replay after lost response: read only, no new admission, no transfer.
  select * into ad from media_batch_fixture.intent_admission where actor=s.actor and client_id=p_client_id for update;
  if found then
   select * into f from media_batch_fixture.e6_fence where actor=s.actor and client_id=p_client_id for update;
   if not found or (f.room,f.contact,f.actor_version,f.contact_version) is distinct from (r.room,r.contact,r.actor_version,r.contact_version) or (ad.issuer,ad.holder,ad.room,ad.body,ad.issue_auth_user,ad.issue_full_manifest) is distinct from (s.session_id,s.session_id,r.room,p_body,s.auth_user,p_manifest) or ad.claimed or ad.issue_expires_at is null or ad.issue_expires_at<=clock_timestamp() then raise exception 'owner_issue_conflict' using errcode='42501'; end if;
   return jsonb_build_object('client_id',p_client_id);
  end if;
  perform media_batch_fixture.issue_intent(s.actor,s.session_id,s.auth_user,r.room,k,p_body,p_manifest);
  insert into media_batch_fixture.e6_fence values(s.actor,p_client_id,r.room,r.contact,r.actor_version,r.contact_version);
  return jsonb_build_object('client_id',p_client_id);
 end if;
 select * into f from media_batch_fixture.e6_fence where actor=s.actor and client_id=p_client_id for update;
 if not found or (f.room,f.contact,f.actor_version,f.contact_version) is distinct from (r.room,r.contact,r.actor_version,r.contact_version) then raise exception 'owner_revision_denied' using errcode='42501'; end if;
 if p_action='handoff_intent' then
  if p_proof is not null or p_path is not null or jsonb_typeof(p_manifest) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_manifest))<>1 or not(p_manifest ? 'target_session') then raise exception 'owner_fields' using errcode='42501'; end if;
  select * into target from media_batch_fixture.e6_session where session_id=p_manifest->>'target_session' and actor=s.actor and auth_user=s.auth_user and aal='aal2' and not_after>clock_timestamp() for share;
  if not found then return jsonb_build_object('transferred',false); end if;
  -- Repeat the same successful handoff while still unclaimed; do not grant another target.
  select * into ad from media_batch_fixture.intent_admission where actor=s.actor and client_id=p_client_id for update;
  if found and s.session_id<>target.session_id and (ad.issuer,ad.holder,ad.room,ad.issue_auth_user) is not distinct from (s.session_id,target.session_id,r.room,s.auth_user) and not ad.claimed and ad.issue_expires_at>clock_timestamp() then
   perform 1 from media_batch_fixture.membership where actor=s.actor and session_id=target.session_id and room=r.room and allowed for share;
   if found then return jsonb_build_object('transferred',true); end if;
  end if;
  return jsonb_build_object('transferred',media_batch_fixture.handoff_intent(s.actor,s.session_id,s.auth_user,target.session_id,r.room,k));
 elsif p_action='prepare' then
  return media_batch_fixture.prepare_intent_ticket(s.actor,s.session_id,s.auth_user,r.room,k,p_body,p_manifest);
 end if;
 select * into t from media_batch_fixture.e6_ticket where actor=s.actor and client_id=p_client_id for update;
 if not found or (t.session_id,t.auth_user,t.room) is distinct from (s.session_id,s.auth_user,r.room) then raise exception 'owner_ticket_denied' using errcode='42501'; end if;
 select id into mid from media_batch_fixture.message where actor=s.actor and client_id=k;
 done:=mid is not null;
 if not done and t.expires_at<=clock_timestamp() then raise exception 'owner_ticket_expired' using errcode='42501'; end if;
 if p_action='read' then
  if p_proof is not null or p_path is not null then raise exception 'owner_fields' using errcode='42501'; end if;
  return jsonb_build_object('actor',t.actor,'room',t.room,'client_id',t.client_id,'manifest',t.manifest,'proof',t.proof,'state',case when done then 'committed' when t.proof is not null then 'verified' else 'pending' end);
 elsif p_action='identity' then
  if p_proof is not null or p_path is null or not(t.manifest @> jsonb_build_array(jsonb_build_object('storage_key',p_path))) then raise exception 'owner_path_denied' using errcode='42501'; end if;
  select * into o from media_batch_fixture.e6_object where storage_key=p_path and auth_user=s.auth_user for share;
  if not found then raise exception 'owner_object_denied' using errcode='42501'; end if;
  return jsonb_build_object('object_id',o.object_id,'object_version',o.object_version);
 elsif p_action='finish' then
  if p_path is not null or (t.proof is not null and p_proof is not null and t.proof is distinct from p_proof) then raise exception 'owner_proof_denied' using errcode='42501'; end if;
  proof:=coalesce(t.proof,p_proof);
  if jsonb_typeof(proof) is distinct from 'array' or jsonb_array_length(proof)<>jsonb_array_length(t.manifest) then raise exception 'owner_proof_denied' using errcode='42501'; end if;
  for i in 0..jsonb_array_length(t.manifest)-1 loop
   a:=t.manifest->i; z:=proof->i; keypath:=a->>'storage_key';
   if (z->>'storage_key',z->>'content_hash',z->'size_bytes',z->>'mime_type',z->'width_px',z->'height_px') is distinct from (keypath,a->>'content_hash',a->'size_bytes',a->>'mime_type',a->'width_px',a->'height_px') or coalesce(z->>'object_version','') in ('','pending') then raise exception 'owner_proof_denied' using errcode='42501'; end if;
   if not done then
    select * into o from media_batch_fixture.e6_object where storage_key=keypath and auth_user=s.auth_user for share;
    if not found or (o.object_id,o.object_version) is distinct from (z->>'object_id',z->>'object_version') then raise exception 'owner_identity_denied' using errcode='42501'; end if;
    insert into media_batch_fixture.verified values((a->>'id')::uuid,s.actor,s.session_id,r.room,a->>'content_hash',(a->>'size_bytes')::bigint,a->>'mime_type',o.object_version,(a->>'width_px')::int,(a->>'height_px')::int,true) on conflict do nothing;
   end if;
   items:=items||jsonb_build_array(jsonb_build_object('asset_id',a->'id','sha256',a->'content_hash','size',a->'size_bytes','mime',a->'mime_type','object_version',z->'object_version'));
  end loop;
  update media_batch_fixture.e6_ticket set proof=coalesce(t.proof,p_proof) where actor=s.actor and client_id=p_client_id and media_batch_fixture.e6_ticket.proof is null;
  -- The existing commit_mock remains the ONLY message/asset/event writer.
  event:=media_batch_fixture.commit_mock(s.actor,s.session_id,r.room,k,t.body,items); mid:=(event->>'message_id')::uuid;
  select jsonb_build_object('message',jsonb_build_object('id',m.id,'client_id',p_client_id,'body',m.body,'conversation_id',m.room,'sender_account_id',m.actor,'deleted_at',null),
   'media',(select jsonb_agg(jsonb_build_object('id',x.asset_id,'sort_index',x.position,'content_hash',x.sha,'message_id',m.id,'conversation_id',m.room,'owner_account_id',m.actor,'storage_key',t.manifest->x.position->>'storage_key','kind','image','mime_type',x.mime,'size_bytes',x.bytes,'width_px',t.manifest->x.position->'width_px','height_px',t.manifest->x.position->'height_px','deleted_at',null) order by x.position) from media_batch_fixture.asset x where x.message_id=m.id)) into strict ack from media_batch_fixture.message m where m.id=mid;
  return ack;
 end if;
 raise exception 'owner_action_denied' using errcode='42501';
end $fn$;
revoke all on all functions in schema media_batch_fixture from public;
revoke all on all tables in schema media_batch_fixture from public;
grant usage on schema media_batch_fixture to e6_fixture_rpc_service,e6_fixture_untrusted;
grant execute on function media_batch_fixture.v21_media_owner_e6(text,jsonb,uuid,text,text,jsonb,jsonb,text) to e6_fixture_rpc_service;
