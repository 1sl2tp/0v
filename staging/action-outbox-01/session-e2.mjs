// E2 staging session projection and reconnect scheduler. UI is an injected adapter.
export function createOutboxSession({controller,outbox,authorized,online=()=>navigator.onLine,visible=()=>!document.hidden,project,accepted,error=()=>{},now=Date.now}){
 if(![authorized,online,visible,project,accepted,error,now].every(x=>typeof x==='function'))throw Error('outbox_session_adapter');
 let stopped=false,timer=null,flight=null;
 const valid=()=>!stopped&&authorized()===true&&outbox.isActive();
 function cancelTimer(){if(timer!==null)clearTimeout(timer);timer=null}
 async function refresh(){if(!valid())return [];const rows=await outbox.list();if(valid())project(rows);return rows}
 function schedule(delay=0){if(!valid()||!online()||!visible())return;cancelTimer();timer=setTimeout(()=>{timer=null;void drain()},Math.max(0,delay))}
 async function drain(){
  if(!valid()||!online()||!visible())return 'inactive';if(flight)return flight;
  flight=(async()=>{let status='idle';try{status=await outbox.wake();const rows=await refresh();if(valid()&&online()&&visible()){const due=rows.filter(r=>r.state==='queued').map(r=>r.nextAt);if(due.length)schedule(Math.max(25,Math.min(...due)-now()))}return status}catch(e){if(valid())error(e);return 'error'}finally{flight=null}})();return flight;
 }
 async function admit(intent){
  if(!valid()||!intent.valid())return {status:'stale'};
  const result=await controller.admitOutbox({...intent,outbox,valid:()=>valid()&&intent.valid()});
  // Admission is durable before any UI mutation, independently of network.
  if(valid()&&['accepted','existing'].includes(result.status)){
   await refresh();
   if(valid()&&intent.valid())accepted(result,intent);
   schedule();
  }return result;
 }
 const hint=()=>{if(valid())schedule()};
 window.addEventListener('online',hint);window.addEventListener('focus',hint);window.addEventListener('pageshow',hint);document.addEventListener('visibilitychange',hint);
 async function start(){await refresh();hint()}
 async function stop({revoke=false}={}){stopped=true;cancelTimer();window.removeEventListener('online',hint);window.removeEventListener('focus',hint);window.removeEventListener('pageshow',hint);document.removeEventListener('visibilitychange',hint);if(revoke)await outbox.revoke();else outbox.close()}
 return Object.freeze({start,admit,drain,stop});
}
