import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyFounderDecisionIdentity} from './founder-decision-identity.mjs';
const subject='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222',nonce='33333333-3333-4333-8333-333333333333',issuer='https://corporate.fixture/auth/v1',now=1700000000000;
const intent={action:'PUBLISH_CONTRACTS',audience:'RPE-SYS-PROJECT-INFRASTRUCTURE-001',digest:'a'.repeat(64),nonce};
const jwt=(over={})=>'header.'+Buffer.from(JSON.stringify({sub:subject,session_id:session,iss:issuer,role:'authenticated',aud:'authenticated',iat:now/1000-10,exp:now/1000+100,...over})).toString('base64url')+'.signature';
const fixture=(over={})=>({individual:jwt(),intent,issuer,now,getUser:async()=>({id:subject,email_confirmed_at:'confirmed'}),checkSession:async(s,t)=>s===subject&&t===session,...over});
test('online verified identity echoes exact intent and never grants Systems authority',async()=>{const x=await verifyFounderDecisionIdentity(fixture());assert.equal(x.status,200);assert.equal(x.body.digest,intent.digest);assert.equal(x.body.session_id,session);assert.equal(x.body.systems_authority,false);assert.equal(x.body.decision_recorded,false);assert.equal(x.body.expires_at,now/1000+60);assert.equal(JSON.stringify(x).includes('signature'),false)});
test('rejected by live issuer even with plausible JWT',async()=>assert.equal((await verifyFounderDecisionIdentity(fixture({getUser:async()=>null}))).status,403));
test('revoked or non-Founder session denied',async()=>assert.equal((await verifyFounderDecisionIdentity(fixture({checkSession:async()=>false}))).status,403));
test('stale, expired, wrong issuer, wrong subject and malformed claims denied',async()=>{for(const o of [{iat:now/1000-301},{exp:now/1000},{iss:'https://wrong'},{sub:nonce},{session_id:'bad'},{role:'service_role'}])assert.equal((await verifyFounderDecisionIdentity(fixture({individual:jwt(o)}))).status,403)});
test('unrecognized action, audience or extra parameter rejected before issuer call',async()=>{for(const i of [{...intent,action:'CERTIFY'},{...intent,audience:'wrong'},{...intent,subject}])assert.equal((await verifyFounderDecisionIdentity(fixture({intent:i,getUser:async()=>{throw Error('called')}}))).status,400)});
test('issuer outage fails closed',async()=>assert.equal((await verifyFounderDecisionIdentity(fixture({getUser:async()=>{throw Error('down')}}))).status,503));

test('fixed diagnostic categories distinguish failures without disclosing values or altering responses',async()=>{
 const cases=[
  [fixture({getUser:async()=>null}),403,'FOUNDER_IDENTITY_REQUIRED','ISSUER_USER_LOOKUP_DENIED'],
  [fixture({individual:jwt({iss:'https://private.invalid'})}),403,'FRESH_INDIVIDUAL_SESSION_REQUIRED','CLAIM_ISSUER_MISMATCH'],
  [fixture({individual:jwt({aud:['authenticated']})}),403,'FRESH_INDIVIDUAL_SESSION_REQUIRED','CLAIM_AUDIENCE_MISMATCH'],
  [fixture({individual:jwt({iat:now/1000-301})}),403,'FRESH_INDIVIDUAL_SESSION_REQUIRED','CLAIM_STALE'],
  [fixture({checkSession:async()=>false}),403,'ACTIVE_FOUNDER_SESSION_REQUIRED','ACTIVE_FOUNDER_SESSION_REQUIRED'],
  [fixture({getUser:async()=>{throw Error('private secret')}}),503,'IDENTITY_VERIFICATION_UNAVAILABLE','IDENTITY_VERIFICATION_UNAVAILABLE']
 ];
 for(const [input,status,error,reason] of cases){
  const seen=[];const out=await verifyFounderDecisionIdentity({...input,onDiagnostic:c=>seen.push(c)});
  assert.deepEqual(out,{status,body:{error}});assert.deepEqual(seen,[reason]);
 }
});
test('diagnostic outage is fail-neutral; verified proof remains identical',async()=>{
 const input=fixture();const expected=await verifyFounderDecisionIdentity(input);
 const observed=await verifyFounderDecisionIdentity({...input,onDiagnostic:()=>{throw Error('logger unavailable')}});
 assert.deepEqual(observed,expected);
 const denied=fixture({checkSession:async()=>false});
 assert.deepEqual(await verifyFounderDecisionIdentity({...denied,onDiagnostic:()=>{throw Error('logger unavailable')}}),await verifyFounderDecisionIdentity(denied));
});
