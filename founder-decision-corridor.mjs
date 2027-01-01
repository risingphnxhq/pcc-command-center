const hex=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function buildPayload(action,input,reference,decision){
 const approval_reference=reference?.trim();
 if(!approval_reference||approval_reference.length>1000)throw Error('Enter a decision reference.');
 if(action==='PUBLISH_CONTRACTS'&&input?.submission&&Array.isArray(input.proposed_canon_records)&&hex.test(input.proposal_sha256??'')&&input.publication_authorized===false)
  return {submission:input.submission,records:input.proposed_canon_records,approved_sha256:input.proposal_sha256,approval_reference};
 if(action==='DECIDE_REVISION'){
  const r=input?.revision??input;
  if(uuid.test(r?.revision_id??'')&&hex.test(r?.scope_sha256??'')&&['FOUNDER_APPROVED_BUILD_ONLY','FOUNDER_HELD'].includes(decision))
   return {revision_id:r.revision_id,scope_sha256:r.scope_sha256,decision,approval_reference};
 }
 if(action==='RECONCILE_CANON'&&input?.project_id==='RPE-SYS-PROJECT-INFRASTRUCTURE-001'&&input?.system_scope==='ORG-PCC-006'&&input?.assignments?.length===15&&input?.new_roots?.length===3)
  return {snapshot:input,approval_reference};
 throw Error('Provide the exact current decision artifact or governing-root preview.');
}
export function initDecisionPanel(doc,client,request=fetch){
 const $=id=>doc.getElementById(id),action=$('founderDecisionAction'),file=$('founderDecisionFile'),choice=$('founderRevisionChoice'),reference=$('founderDecisionReference'),prepare=$('founderDecisionPrepare'),commit=$('founderDecisionCommit'),confirm=$('founderDecisionConfirm'),preview=$('founderDecisionPreview'),status=$('founderDecisionStatus'),canon=$('founderCanonPreview');
 let input=null,prepared=null,busy=false;
 const invalidate=()=>{prepared=null;confirm.checked=false;confirm.disabled=true;commit.disabled=true;prepare.disabled=busy||!input||!action.value;};
 async function send(body){
  const entry=sessionStorage.getItem('pccEntrySession');if(!entry)throw Error('Enter PCC using the existing passphrase first.');
  const current=await client.auth.getSession();if(!current.data?.session)throw Error('Use the existing individual Founder sign-in on the Command Floor.');
  const fresh=await client.auth.refreshSession();const token=fresh.data?.session?.access_token;if(fresh.error||!token)throw Error('Existing Founder session unavailable; use the established sign-in.');
  const res=await request('https://oyjmpbuxvfxusmbouldi.supabase.co/functions/v1/pcc-founder-decision-v1',{method:'POST',redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+entry,'X-PCC-Individual-Authorization':'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await res.json();if(!res.ok)throw Error('Decision held. No approval inferred. Check PCC receipts before retrying.');return data;
 }
 action.addEventListener('change',()=>{input=null;file.value='';file.hidden=action.value==='RECONCILE_CANON';$('founderDecisionFileLabel').hidden=file.hidden;canon.hidden=!file.hidden;choice.hidden=action.value!=='DECIDE_REVISION';invalidate();preview.textContent='No decision prepared.';});
 file.addEventListener('change',async()=>{const selected=file.files?.[0],selectedAction=action.value;input=null;invalidate();try{if(!selected||selected.size>200000)throw Error('Choose an exact JSON artifact under 200 KB.');const data=JSON.parse(await selected.text());if(action.value!==selectedAction||file.files?.[0]!==selected)return;input=data;preview.textContent=JSON.stringify(data,null,2);status.textContent='Artifact loaded for review.';}catch{status.textContent='Invalid or oversized JSON artifact.';}invalidate();});
 reference.addEventListener('input',invalidate);choice.addEventListener('change',invalidate);confirm.addEventListener('change',()=>{commit.disabled=busy||!prepared||!confirm.checked});
 function lock(v){busy=v;for(const el of [action,file,choice,reference,canon])el.disabled=v;prepare.disabled=v||!input;confirm.disabled=v||!prepared;commit.disabled=v||!prepared||!confirm.checked;}
 canon.addEventListener('click',async()=>{if(busy)return;input=null;invalidate();lock(true);try{const r=await send({operation:'PREVIEW_CANON'});if(r.status!=='CANON_PREVIEW_ONLY')throw Error('Unexpected preview.');input=r.snapshot;preview.textContent=JSON.stringify(input,null,2);}catch(e){status.textContent=e.message;}finally{lock(false)}});
 prepare.addEventListener('click',async()=>{if(busy)return;invalidate();lock(true);try{const a=action.value,payload=buildPayload(a,input,reference.value,choice.value),r=await send({operation:'PREPARE',action:a,payload});if(r.status!=='PREPARED'||r.action!==a||!hex.test(r.digest)||!uuid.test(r.nonce)||r.deployment_authorized!==false)throw Error('Exact preparation not verified.');prepared={action:a,digest:r.digest,nonce:r.nonce};preview.textContent=JSON.stringify({action:a,digest:r.digest,payload},null,2);status.textContent='Prepared only. Review the exact payload and confirm separately.';}catch(e){status.textContent=e.message;}finally{lock(false)}});
 commit.addEventListener('click',async()=>{if(busy||!prepared||!confirm.checked)return;const exact=prepared;lock(true);try{const r=await send({operation:'COMMIT',...exact,confirm:true});if(r.deployment_authorized!==false||!['CONTRACTS_PUBLISHED_REGISTRATION_AUTHORIZED','EXISTS','FOUNDER_APPROVED_BUILD_ONLY','FOUNDER_HELD','RECONCILED','ALREADY_RECONCILED'].includes(r.status))throw Error('Decision receipt not verified.');preview.textContent=JSON.stringify(r,null,2);status.textContent='PCC returned a decision receipt. No deployment or certification authorized.';prepared=null;confirm.checked=false;}catch(e){status.textContent=e.message;}finally{lock(false)}});
}
if(typeof document!=='undefined'&&document.getElementById('founderDecisionPanel')){
 const client=window.supabase.createClient('https://ttkceizmjeckrorhkhfr.supabase.co','sb_publishable_v3-qGYPg-tSY-G4cX47HRg_TgMnYEbO',{auth:{persistSession:true,autoRefreshToken:true}});
 initDecisionPanel(document,client);
}
