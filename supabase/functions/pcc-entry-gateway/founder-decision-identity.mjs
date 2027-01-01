// Read-only online identity proof. Never grants Systems authority or returns a bearer token.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex=/^[0-9a-f]{64}$/;
export const actions=Object.freeze(['PUBLISH_CONTRACTS','DECIDE_REVISION','RECONCILE_CANON']);
const denial=(status,error)=>({status,body:{error}});
function verifiedClaims(token){
  const parts=token.split('.');
  if(parts.length!==3||parts[1].length>8192)throw Error('TOKEN_FORMAT');
  const s=parts[1].replace(/-/g,'+').replace(/_/g,'/');
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0))));
}
export async function verifyFounderDecisionIdentity({individual,intent,issuer,now,getUser,checkSession,onDiagnostic=()=>{}}){
 const report=code=>{try{onDiagnostic(code)}catch{/* Operational telemetry must not change authorization. */}};
 const held=(status,error,reason=error)=>{report(reason);return denial(status,error)};
 if(!intent||typeof intent!=='object'||Array.isArray(intent)||Object.keys(intent).sort().join(',')!=='action,audience,digest,nonce'||
 intent.audience!=='RPE-SYS-PROJECT-INFRASTRUCTURE-001'||!actions.includes(intent.action)||!hex.test(intent.digest)||!uuid.test(intent.nonce))
 return held(400,'INVALID_DECISION_INTENT');
 if(typeof individual!=='string'||!individual||individual.length>16000)return held(401,'INDIVIDUAL_SIGN_IN_REQUIRED');
 try{
  // Decode claims only AFTER the issuer has validated this exact JWT.
  const user=await getUser(individual);
  if(!user?.email_confirmed_at||!uuid.test(user.id))return held(403,'FOUNDER_IDENTITY_REQUIRED',!user?'ISSUER_USER_LOOKUP_DENIED':!user.email_confirmed_at?'ISSUER_EMAIL_UNCONFIRMED':'ISSUER_SUBJECT_INVALID');
  const c=verifiedClaims(individual), t=Math.floor(now/1000);
  const problem=c.sub!==user.id?'CLAIM_SUBJECT_MISMATCH':c.iss!==issuer?'CLAIM_ISSUER_MISMATCH':c.role!=='authenticated'?'CLAIM_ROLE_MISMATCH':c.aud!=='authenticated'?'CLAIM_AUDIENCE_MISMATCH':!uuid.test(c.session_id)?'CLAIM_SESSION_INVALID':
   !Number.isInteger(c.iat)||!Number.isInteger(c.exp)?'CLAIM_TIME_INVALID':c.iat>t+5?'CLAIM_ISSUED_IN_FUTURE':t-c.iat>300?'CLAIM_STALE':c.exp<=t?'CLAIM_EXPIRED':null;
  if(problem)return held(403,'FRESH_INDIVIDUAL_SESSION_REQUIRED',problem);
  if(await checkSession(user.id,c.session_id)!==true)return held(403,'ACTIVE_FOUNDER_SESSION_REQUIRED');
  report('IDENTITY_VERIFIED_ONLY');
  return {status:200,body:{status:'IDENTITY_VERIFIED_ONLY',issuer,subject:user.id,session_id:c.session_id,
    audience:intent.audience,action:intent.action,digest:intent.digest,nonce:intent.nonce,expires_at:Math.min(c.exp,t+60),
    systems_authority:false,decision_recorded:false}};
 }catch{return held(503,'IDENTITY_VERIFICATION_UNAVAILABLE');}
}
