// Candidate capability only; never deploy or grant access to production.
import assert from "node:assert/strict";
const once=(s,a,b)=>{assert.equal(s.split(a).length,2,"exact capability anchor");return s.replace(a,()=>b)};
export function addCapabilitySQL(sql){
 return once(sql,"result:=jsonb_build_object('account',s.account_id,'session',s.auth_session_id,'contact',s.contact_id);","result:=jsonb_build_object('account',s.account_id,'session',s.auth_session_id,'contact',s.contact_id,'shared_protocol','action-once-media-v1');");
}
export function addCapabilityHandler(s){
 s=once(s,'["prepare","finish","issue","handoff","receipt"].includes(route)','["prepare","finish","issue","handoff","receipt","capability"].includes(route)');
 const from='if(!exact(body,["prepare","issue"].includes(route)?["room","client_id","body","images"]:route==="handoff"?["room","client_id","target_session"]:["room","client_id"])||!uuid(body.room)||typeof body.client_id!=="string"||!body.client_id.startsWith("0v:")||!uuid(body.client_id.slice(3)))bad();';
 s=once(s,from,'if(route==="capability"){if(!exact(body,["room"])||!uuid(body.room))bad();}else '+from);
 return once(s,'   if(!uuid(scope.account))bad(403);',`   if(!uuid(scope.account))bad(403);
   if(route==="capability"){
    if(scope.shared_protocol!=="action-once-media-v1"||!uuid(scope.contact)||!uuid(scope.session)||scope.session!==claims.session_id)bad(403);
    return reply(200,{ok:true,protocol:scope.shared_protocol,account:scope.account,contact:scope.contact,room,session:scope.session});
   }`);
}
