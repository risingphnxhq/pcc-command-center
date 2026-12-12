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
})();