-- Batch media transaction candidate: disposable forward_fixture_ci ONLY.
-- Synthetic trusted verification rows; NOT an endpoint, grants, auth adapter or v21 integration.
do $$ begin if current_database() <> 'forward_fixture_ci' then raise exception 'fixture database required'; end if; end $$;
create schema media_batch_fixture;
create table media_batch_fixture.membership(actor text, session_id text, room text, allowed boolean not null, primary key(actor,session_id,room));
-- Shared-intent fixture metadata only. Ordinary non-shared client keys retain legacy behavior.
create table media_batch_fixture.intent_admission(actor text not null,room text not null,client_id text not null,binding text not null,issuer text not null,holder text not null,claimed boolean not null,body text not null,manifest jsonb not null,issue_full_manifest jsonb,issue_auth_user text,issue_expires_at timestamptz,primary key(actor,client_id));
-- Exact E6 staging RPC adapter metadata, no message writer or production grant.
create table media_batch_fixture.e6_ticket(actor text not null,client_id text not null,room text not null,session_id text not null,auth_user text not null,body text not null,manifest jsonb not null,proof jsonb,expires_at timestamptz not null,primary key(actor,client_id),foreign key(actor,client_id) references media_batch_fixture.intent_admission(actor,client_id));
create table media_batch_fixture.verified(
 asset uuid primary key, actor text not null, session_id text not null, room text not null,
 sha text not null check(sha ~ '^[a-f0-9]{64}$'), bytes bigint not null check(bytes between 1 and 15728640),
 mime text not null check(mime in ('image/jpeg','image/png')), object_version text not null,
 width int not null check(width between 1 and 4096), height int not null check(height between 1 and 4096),
 check(width::bigint*height<=4000000), valid boolean not null
);
create table media_batch_fixture.message(
 id uuid primary key default gen_random_uuid(), actor text not null, session_id text not null, room text not null,
 client_id uuid not null, body text not null, manifest jsonb not null, unique(actor,client_id)
);
create table media_batch_fixture.asset(
 asset_id uuid primary key references media_batch_fixture.verified(asset), message_id uuid not null references media_batch_fixture.message(id),
 position int not null check(position between 0 and 7), sha text not null, bytes bigint not null, mime text not null,
 object_version text not null, unique(message_id,position)
);
create table media_batch_fixture.event(message_id uuid primary key references media_batch_fixture.message(id), payload jsonb not null);
-- A trusted synthetic actor/session and verified-object inventory substitute for the official
-- server owner. No client may assert that its own uploaded bytes are verified.
create function media_batch_fixture.commit_mock(p_actor text,p_session text,p_room text,p_client uuid,p_body text,p_items jsonb)
returns jsonb language plpgsql set search_path='' as $fn$
declare prior media_batch_fixture.message; admission media_batch_fixture.intent_admission; proof media_batch_fixture.verified; item jsonb; n int; i int:=0; mid uuid; ack jsonb; ids uuid[]:='{}'; a uuid;
begin
 if p_actor is null or p_session is null or p_room is null or p_client is null or p_body is null or char_length(p_body)>8000 or jsonb_typeof(p_items) is distinct from 'array' then raise exception 'invalid_manifest'; end if;
 n:=jsonb_array_length(p_items); if n not between 1 and 8 then raise exception 'invalid_count'; end if;
 perform pg_advisory_xact_lock(hashtextextended('batch:'||p_actor||':'||p_client::text,0));
 -- Lock current permission: a revoked membership cannot return even a previous ACK.
 perform 1 from media_batch_fixture.membership where actor=p_actor and session_id=p_session and room=p_room and allowed for share;
 if not found then raise exception 'room_forbidden' using errcode='42501'; end if;
 -- Admission metadata is locked in the EXISTING atomic commit, before lookup/replay or writes.
 select * into admission from media_batch_fixture.intent_admission where actor=p_actor and client_id='0v:'||p_client::text for share;
 if found then
  if not admission.claimed or (admission.holder,admission.room,admission.body) is distinct from (p_session,p_room,p_body)
    or admission.manifest is distinct from (select jsonb_agg(value-'object_version' order by ord) from jsonb_array_elements(p_items) with ordinality as j(value,ord))
  then raise exception 'shared_intent_denied' using errcode='42501'; end if;
 end if;
 select * into prior from media_batch_fixture.message where actor=p_actor and client_id=p_client;
 if found then
  if (prior.session_id,prior.room,prior.body,prior.manifest) is distinct from (p_session,p_room,p_body,p_items) then raise exception 'manifest_conflict'; end if;
  select payload into strict ack from media_batch_fixture.event where message_id=prior.id;
  return ack;
 end if;
 -- Validate every item before publishing a message. Proof is read under lock.
 for item in select value from jsonb_array_elements(p_items) loop
  if jsonb_typeof(item) is distinct from 'object' or not (item ?& array['asset_id','sha256','size','mime','object_version']) or
     jsonb_typeof(item->'size') is distinct from 'number' or (item->>'size') !~ '^[1-9][0-9]{0,7}$' or
     (item->>'sha256') is null or (item->>'sha256') !~ '^[a-f0-9]{64}$' or
     (item->>'mime') is null or (item->>'mime') not in ('image/jpeg','image/png') or
     (item->>'object_version') is null or (item->>'object_version')='' then raise exception 'invalid_item'; end if;
  a:=(item->>'asset_id')::uuid; if a is null or a=any(ids) then raise exception 'duplicate_asset'; end if; ids:=array_append(ids,a);
  select * into proof from media_batch_fixture.verified where asset=a for share;
  if not found or not proof.valid or (proof.actor,proof.session_id,proof.room,proof.sha,proof.bytes,proof.mime,proof.object_version) is distinct from
     (p_actor,p_session,p_room,item->>'sha256',(item->>'size')::bigint,item->>'mime',item->>'object_version') then raise exception 'object_unverified' using errcode='42501'; end if;
 end loop;
 insert into media_batch_fixture.message(actor,session_id,room,client_id,body,manifest) values(p_actor,p_session,p_room,p_client,p_body,p_items) returning id into mid;
 for item in select value from jsonb_array_elements(p_items) loop
  insert into media_batch_fixture.asset(asset_id,message_id,position,sha,bytes,mime,object_version)
  values((item->>'asset_id')::uuid,mid,i,item->>'sha256',(item->>'size')::bigint,item->>'mime',item->>'object_version');i:=i+1;
 end loop;
 ack:=jsonb_build_object('state','committed','account',p_actor,'room',p_room,'client_id',p_client,'message_id',mid,'body',p_body,'assets',
  (select jsonb_agg(jsonb_build_object('asset_id',asset_id,'position',position,'sha256',sha,'size',bytes,'mime',mime,'object_version',object_version) order by position) from media_batch_fixture.asset where message_id=mid));
 insert into media_batch_fixture.event values(mid,ack);
 return ack;
end $fn$;

-- E3h: staging-only owner lifecycle. No message/asset/event write in these functions.
-- Both sides use independently verified sessions at the trusted adapter.
create function media_batch_fixture.issue_intent(p_actor text,p_session text,p_user text,p_room text,p_client uuid,p_body text,p_manifest jsonb)
returns text language plpgsql set search_path='' as $fn$
declare k text:='0v:'||p_client::text; reduced jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('batch:'||p_actor||':'||p_client::text,0));
 perform 1 from media_batch_fixture.membership where actor=p_actor and session_id=p_session and room=p_room and allowed for share;
 if not found then raise exception 'shared_intent_denied' using errcode='42501'; end if;
 if p_body is null or char_length(p_body)>8000 or jsonb_typeof(p_manifest) is distinct from 'array' or jsonb_array_length(p_manifest) not between 1 and 8 then raise exception 'invalid_manifest'; end if;
 if exists(select 1 from media_batch_fixture.message where actor=p_actor and client_id=p_client) then raise exception 'shared_intent_conflict'; end if;
 if p_user is null then raise exception 'shared_intent_denied' using errcode='42501'; end if;
 select jsonb_agg(jsonb_build_object('asset_id',value->'id','sha256',value->'content_hash','size',value->'size_bytes','mime',value->'mime_type') order by ord) into reduced from jsonb_array_elements(p_manifest) with ordinality as j(value,ord);
 insert into media_batch_fixture.intent_admission(actor,room,client_id,binding,issuer,holder,claimed,body,manifest,issue_full_manifest,issue_auth_user,issue_expires_at)
 values(p_actor,p_room,k,'e6-owner-issued',p_session,p_session,false,p_body,reduced,p_manifest,p_user,clock_timestamp()+interval '15 minutes');
 return k;
end $fn$;
create function media_batch_fixture.handoff_intent(p_actor text,p_session text,p_user text,p_target text,p_room text,p_client uuid)
returns boolean language plpgsql set search_path='' as $fn$
declare k text:='0v:'||p_client::text; n int;
begin
 perform pg_advisory_xact_lock(hashtextextended('batch:'||p_actor||':'||p_client::text,0));
 if p_session=p_target then return false; end if;
 perform 1 from media_batch_fixture.membership where actor=p_actor and session_id=p_session and room=p_room and allowed for share;
 if not found then return false; end if;
 perform 1 from media_batch_fixture.membership where actor=p_actor and session_id=p_target and room=p_room and allowed for share;
 if not found then return false; end if;
 update media_batch_fixture.intent_admission set holder=p_target where actor=p_actor and room=p_room and client_id=k and issuer=p_session and holder=p_session and not claimed and issue_auth_user=p_user and issue_expires_at>clock_timestamp();
 get diagnostics n=row_count;
 return n=1;
end $fn$;
create function media_batch_fixture.prepare_intent_ticket(p_actor text,p_session text,p_user text,p_room text,p_client uuid,p_body text,p_manifest jsonb)
returns jsonb language plpgsql set search_path='' as $fn$
declare k text:='0v:'||p_client::text; a media_batch_fixture.intent_admission; t media_batch_fixture.e6_ticket; reduced jsonb; is_committed boolean;
begin
 perform pg_advisory_xact_lock(hashtextextended('batch:'||p_actor||':'||p_client::text,0));
 perform 1 from media_batch_fixture.membership where actor=p_actor and session_id=p_session and room=p_room and allowed for share;
 if not found then raise exception 'shared_intent_denied' using errcode='42501'; end if;
 select * into a from media_batch_fixture.intent_admission where actor=p_actor and client_id=k for update;
 if not found or (a.holder,a.room,a.body) is distinct from (p_session,p_room,p_body) then raise exception 'shared_intent_denied' using errcode='42501'; end if;
 select jsonb_agg(jsonb_build_object('asset_id',value->'id','sha256',value->'content_hash','size',value->'size_bytes','mime',value->'mime_type') order by ord) into reduced from jsonb_array_elements(p_manifest) with ordinality as j(value,ord);
 if a.manifest is distinct from reduced or a.issue_full_manifest is distinct from p_manifest or a.issue_auth_user is distinct from p_user or (not a.claimed and (a.issue_expires_at is null or a.issue_expires_at<=clock_timestamp())) then raise exception 'shared_intent_denied' using errcode='42501'; end if;
 select * into t from media_batch_fixture.e6_ticket where actor=p_actor and client_id=k for update;
 select exists(select 1 from media_batch_fixture.message where actor=p_actor and client_id=p_client) into is_committed;
 if found and t.actor is not null then
   if (t.session_id,t.auth_user,t.room,t.body,t.manifest) is distinct from (p_session,p_user,p_room,p_body,p_manifest) or (not is_committed and t.expires_at<=clock_timestamp()) then raise exception 'shared_intent_denied' using errcode='42501'; end if;
 else
   if a.claimed or is_committed then raise exception 'shared_intent_conflict'; end if;
   update media_batch_fixture.intent_admission set claimed=true where actor=p_actor and client_id=k;
   insert into media_batch_fixture.e6_ticket(actor,client_id,room,session_id,auth_user,body,manifest,expires_at)
   values(p_actor,k,p_room,p_session,p_user,p_body,p_manifest,clock_timestamp()+interval '15 minutes') returning * into t;
 end if;
 return jsonb_build_object('state',case when is_committed then 'committed' when t.proof is not null then 'verified' else 'pending' end,'expires_at',t.expires_at);
end $fn$;

revoke all on media_batch_fixture.intent_admission,media_batch_fixture.e6_ticket from public;
revoke all on schema media_batch_fixture from public;
revoke all on all functions in schema media_batch_fixture from public;
-- Inputs below are synthetic; no existing chat rows, Storage, financial tables or roles.
insert into media_batch_fixture.membership values ('A','S','R',true),('A','S2','R',true),('B','T','R',true),('A','S','X',false);
insert into media_batch_fixture.verified
select ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'A','S','R',repeat(case when i%2=0 then 'a' else 'b' end,64),100+i,case when i%2=0 then 'image/jpeg' else 'image/png' end,'v1',16,24,true
from generate_series(1,10) i;
create function media_batch_fixture.items(p_start int,p_end int) returns jsonb language sql stable set search_path='' as $$
 select jsonb_agg(jsonb_build_object('asset_id',asset,'sha256',sha,'size',bytes,'mime',mime,'object_version',object_version) order by asset)
 from media_batch_fixture.verified where asset between ('10000000-0000-4000-8000-'||lpad(p_start::text,12,'0'))::uuid and ('10000000-0000-4000-8000-'||lpad(p_end::text,12,'0'))::uuid
$$;
revoke all on function media_batch_fixture.items(int,int) from public;
do $test$
declare m jsonb:=media_batch_fixture.items(1,8); ack jsonb; again jsonb; bad jsonb; k uuid:='20000000-0000-4000-8000-000000000001'; failkey uuid:='20000000-0000-4000-8000-000000000002'; msg uuid;
begin
 ack:=media_batch_fixture.commit_mock('A','S','R',k,'Mẫu bánh Tết',m);msg:=(ack->>'message_id')::uuid;
 if ack->>'state'<>'committed' or ack->>'body'<>'Mẫu bánh Tết' or jsonb_array_length(ack->'assets')<>8 then raise exception 'bad ACK';end if;
 if (select count(*) from media_batch_fixture.asset where message_id=msg)<>8 or (select count(*) from media_batch_fixture.event where message_id=msg)<>1 then raise exception 'bad commit';end if;
 for i in 0..7 loop
  if (ack->'assets'->i->>'position')::int<>i or ack->'assets'->i->>'asset_id'<>m->i->>'asset_id' then raise exception 'order changed';end if;
 end loop;
 again:=media_batch_fixture.commit_mock('A','S','R',k,'Mẫu bánh Tết',m);if again<>ack then raise exception 'retry ACK changed';end if;
 begin perform media_batch_fixture.commit_mock('A','S','R',k,'changed',m);raise exception 'accepted conflict';exception when others then if SQLERRM<>'manifest_conflict' then raise;end if;end;
 begin perform media_batch_fixture.commit_mock('A','S2','R',k,'Mẫu bánh Tết',m);raise exception 'accepted session change';exception when others then if SQLERRM<>'manifest_conflict' then raise;end if;end;
 begin perform media_batch_fixture.commit_mock('A','S','X',k,'Mẫu bánh Tết',m);raise exception 'accepted unauthorized room';exception when insufficient_privilege then null;end;
 begin perform media_batch_fixture.commit_mock('B','T','R',failkey,'wrong actor',m);raise exception 'accepted foreign asset';exception when insufficient_privilege then null;end;
 begin perform media_batch_fixture.commit_mock('A','S','R',failkey,'',media_batch_fixture.items(1,9));raise exception 'accepted nine';exception when others then if SQLERRM<>'invalid_count' then raise;end if;end;
 begin perform media_batch_fixture.commit_mock('A','S','R',failkey,'','[]'::jsonb);raise exception 'accepted zero';exception when others then if SQLERRM<>'invalid_count' then raise;end if;end;
 bad:=jsonb_set(media_batch_fixture.items(9,10),'{1,sha256}',to_jsonb(repeat('c',64)));
 begin perform media_batch_fixture.commit_mock('A','S','R',failkey,'invalid second proof',bad);raise exception 'accepted bad proof';exception when insufficient_privilege then null;end;
 -- Force failure AFTER first asset insert: second asset belongs to previously committed batch.
 bad:=media_batch_fixture.items(9,9)||media_batch_fixture.items(1,1);
 begin perform media_batch_fixture.commit_mock('A','S','R',failkey,'rollback after insert',bad);raise exception 'accepted reused asset';exception when unique_violation then null;end;
 if exists(select 1 from media_batch_fixture.message where client_id=failkey) or exists(select 1 from media_batch_fixture.asset where asset_id='10000000-0000-4000-8000-000000000009') or (select count(*) from media_batch_fixture.event)<>1 then raise exception 'partial commit';end if;
 update media_batch_fixture.membership set allowed=false where actor='A' and session_id='S' and room='R';
 begin perform media_batch_fixture.commit_mock('A','S','R',k,'Mẫu bánh Tết',m);raise exception 'replay after revoke';exception when insufficient_privilege then null;end;
 update media_batch_fixture.membership set allowed=true where actor='A' and session_id='S' and room='R';
end $test$;
