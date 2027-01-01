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
export async function verifyFounderDecisionIdentity({individual,intent,issuer,now,getUser,checkSession}){
 if(!intent||typeof intent!=='object'||Array.isArray(intent)||Object.keys(intent).sort().join(',')!=='action,audience,digest,nonce'||
 intent.audience!=='RPE-SYS-PROJECT-INFRASTRUCTURE-001'||!actions.includes(intent.action)||!hex.test(intent.digest)||!uuid.test(intent.nonce))
 return denial(400,'INVALID_DECISION_INTENT');
 if(typeof individual!=='string'||!individual||individual.length>16000)return denial(401,'INDIVIDUAL_SIGN_IN_REQUIRED');
 try{
  // Decode claims only AFTER the issuer has validated this exact JWT.
  const user=await getUser(individual);
  if(!user?.email_confirmed_at||!uuid.test(user.id))return denial(403,'FOUNDER_IDENTITY_REQUIRED');
  const c=verifiedClaims(individual), t=Math.floor(now/1000);
  if(c.sub!==user.id||c.iss!==issuer||c.role!=='authenticated'||c.aud!=='authenticated'||!uuid.test(c.session_id)||
     !Number.isInteger(c.iat)||!Number.isInteger(c.exp)||c.iat>t+5||t-c.iat>300||c.exp<=t)
    return denial(403,'FRESH_INDIVIDUAL_SESSION_REQUIRED');
  if(await checkSession(user.id,c.session_id)!==true)return denial(403,'ACTIVE_FOUNDER_SESSION_REQUIRED');
  return {status:200,body:{status:'IDENTITY_VERIFIED_ONLY',issuer,subject:user.id,session_id:c.session_id,
    audience:intent.audience,action:intent.action,digest:intent.digest,nonce:intent.nonce,expires_at:Math.min(c.exp,t+60),
    systems_authority:false,decision_recorded:false}};
 }catch{return denial(503,'IDENTITY_VERIFICATION_UNAVAILABLE');}
}
