(()=>{'use strict';
const PROJECT_URL='https://oyjmpbuxvfxusmbouldi.supabase.co';
const PUBLISHABLE_KEY='sb_publishable_rwTE4QRlQkzr0R0f5t5ylA_a9zuj0eE';
const $=id=>document.getElementById(id);
const status=$('founderGate2Status'),form=$('founderGate2Login'),run=$('founderGate2Run'),output=$('founderGate2Output');
if(!status||!form||!run||!output||!window.supabase)return;
const client=window.supabase.createClient(PROJECT_URL,PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
function showStatus(message){status.textContent=message}
function showOutput(value){output.textContent=typeof value==='string'?value:JSON.stringify(value,null,2)}
async function refreshSession(){
  try{
    const {data,error}=await client.auth.getSession();
    if(error)throw error;
    const ready=!!data?.session?.access_token;
    run.disabled=!ready;
    showStatus(ready?'Supabase Auth session found. PCC will verify the Founder mapping when preflight runs.':'Sign in with the Founder Supabase Auth identity, then run the read-only preflight.');
  }catch{
    run.disabled=true;
    showStatus('Could not read Supabase Auth session. Refresh PCC and try again.');
  }
}
form.addEventListener('submit',async event=>{
  event.preventDefault();
  const button=form.querySelector('button[type="submit"]');
  const email=$('founderGate2Email').value.trim();
  const password=$('founderGate2Password').value;
  $('founderGate2Password').value='';
  button.disabled=true;
  showStatus('Authenticating with Systems Supabase…');
  try{
    const {error}=await client.auth.signInWithPassword({email,password});
    if(error)throw error;
    showOutput('Signed in. Run the read-only PCC preflight to verify the Founder mapping.');
    await refreshSession();
  }catch{
    run.disabled=true;
    showStatus('Founder Supabase Auth sign-in failed. Check the account and try again.');
  }finally{button.disabled=false}
});
run.addEventListener('click',async()=>{
  run.disabled=true;
  showStatus('Checking Founder identity, Gate 1, Gate 2 and current scope…');
  showOutput('Preflight in progress.');
  try{
    const {data,error}=await client.rpc('pcc_founder_gate2_preflight_v1');
    if(error)throw error;
    showOutput(data);
    const serialized=JSON.stringify(data);
    showStatus(serialized&&/FOUNDER_SESSION_BOUND/i.test(serialized)
      ?'Founder session verified by PCC. Review the returned gate and artifact prerequisites.'
      :'PCC returned the preflight result. Review the returned status and prerequisites.');
  }catch(error){
    showStatus('PCC preflight did not complete. No approval was recorded.');
    showOutput({error:error?.code||'PREFLIGHT_FAILED',message:error?.message||'Request failed'});
  }finally{await refreshSession()}
});
client.auth.onAuthStateChange(()=>setTimeout(refreshSession,0));
refreshSession();
// Separate, explicit, revision-bound Founder decision. Never use Gate 2 approval as authority.
const canonConfirm=$('projectCanonConfirm'),canonApprove=$('projectCanonApprove'),canonStatus=$('projectCanonStatus'),canonOutput=$('projectCanonOutput');
if(canonConfirm&&canonApprove&&canonStatus&&canonOutput){
  const reference='Founder approval: Project Infrastructure canon reconciliation; PR #53 b7731434d8430c34ba533575a49ac9d1c98c278d; production migration 20261230191452; preserve retired bridge lineage; 15 existing assignments only';
  let busy=false,recorded=false,sessionReady=false;
  const updateButton=()=>{canonApprove.disabled=busy||recorded||!sessionReady||!canonConfirm.checked};
  async function refreshCanonSession(){
    try{
      const {data,error}=await client.auth.getSession();
      sessionReady=!error&&!!data?.session?.access_token;
      if(!busy&&!recorded)canonStatus.textContent=sessionReady?'Session found. PCC will verify Founder identity and the exact governing scope server-side.':'Sign in using the Systems Founder identity above.';
    }catch{sessionReady=false;if(!busy&&!recorded)canonStatus.textContent='Systems session unavailable.'}
    updateButton();
  }
  canonConfirm.addEventListener('change',updateButton);
  canonApprove.addEventListener('click',async()=>{
    if(busy||recorded||!sessionReady||!canonConfirm.checked)return;
    busy=true;updateButton();
    canonStatus.textContent='Submitting the exact Founder decision to PCC…';
    try{
      const {data:session,error:sessionError}=await client.auth.getSession();
      if(sessionError||!session?.session?.access_token)throw Error('FOUNDER_SESSION_REQUIRED');
      const {data,error}=await client.rpc('pcc_founder_reconcile_project_persona_canon_v1',{p_approval_reference:reference});
      if(error)throw error;
      if(!data||!['RECONCILED','ALREADY_RECONCILED'].includes(data.status)||data.mission_count!==15||!data.receipt_id||data.deployment_authorized!==false)throw Error('UNVERIFIED_PCC_RESPONSE');
      recorded=true;
      canonOutput.textContent=JSON.stringify({status:data.status,receipt_id:data.receipt_id,mission_count:data.mission_count,deployment_authorized:false},null,2);
      canonStatus.textContent='PCC returned a durable Founder decision receipt for 15 assignments. Independent verification remains required.';
    }catch(error){
      canonConfirm.checked=false;
      canonOutput.textContent=String(error?.message||'DECISION_FAILED').slice(0,300);
      canonStatus.textContent='PCC did not return a verified success receipt. Check the result before retrying.';
    }finally{busy=false;await refreshCanonSession()}
  });
  client.auth.onAuthStateChange(()=>setTimeout(refreshCanonSession,0));refreshCanonSession();
}
})();
