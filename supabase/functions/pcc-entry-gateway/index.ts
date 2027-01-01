import { verifyFounderDecisionIdentity } from "./founder-decision-identity.mjs";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const allowedOrigin = "https://command.risingphoenixhq.com";
const cors = {
  "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-pcc-individual-authorization, x-pcc-founder-session",
  "Access-Control-Max-Age": "600",
  Vary: "Origin",
};
function reply(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
const encoder = new TextEncoder();
function b64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function unb64url(value: string) {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (letter) => letter.charCodeAt(0));
}
async function key(secret: string) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function equalSecrets(a: string, b: string) {
  const aHash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(a)));
  const bHash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(b)));
  let diff = 0;
  for (let i = 0; i < aHash.length; i++) diff |= aHash[i] ^ bHash[i];
  return diff === 0;
}
async function issue(secret: string) {
  const data = b64url(encoder.encode(JSON.stringify({ scope: "PCC_REGISTERED_READ", exp: Date.now() + 10 * 60_000, nonce: crypto.randomUUID() })));
  const signature = b64url(new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret), encoder.encode(data))));
  return data + "." + signature;
}
async function issueFounderPrivate(secret: string, subject: string) {
  const data = b64url(encoder.encode(JSON.stringify({ scope: "PCC_FOUNDER_PRIVATE", sub: subject, exp: Date.now() + 30 * 60_000, nonce: crypto.randomUUID() })));
  const signature = b64url(new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret), encoder.encode(data))));
  return data + "." + signature;
}
async function valid(token: string, secret: string) {
  const parts = token.split(".");
  if (parts.length !== 2 || parts[0].length > 1024 || parts[1].length > 128) return false;
  try {
    const ok = await crypto.subtle.verify("HMAC", await key(secret), unb64url(parts[1]), encoder.encode(parts[0]));
    if (!ok) return false;
    const payload = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
    return payload.scope === "PCC_REGISTERED_READ" && Number.isFinite(payload.exp) && payload.exp > Date.now() && payload.exp < Date.now() + 10 * 60_000;
  } catch { return false; }
}
async function founderPrivateSubject(token: string, secret: string): Promise<string | null> {
  const parts = token.split(".");
  if (parts.length !== 2 || parts[0].length > 1024 || parts[1].length > 128) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await key(secret), unb64url(parts[1]), encoder.encode(parts[0]));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
    return payload.scope === "PCC_FOUNDER_PRIVATE" && typeof payload.sub === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.sub) &&
      Number.isFinite(payload.exp) && payload.exp > Date.now() && payload.exp < Date.now() + 30 * 60_000 ? payload.sub : null;
  } catch { return null; }
}
Deno.serve(async (request) => {
  const origin = request.headers.get("Origin");
  if (origin !== allowedOrigin) return reply({ error: "ORIGIN_DENIED" }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const url = new URL(request.url);
  const path = url.pathname.split("/").pop();
  const gateSecret = Deno.env.get("PCC_GATE_PASSPHRASE");
  const signingKey = Deno.env.get("PCC_GATE_SIGNING_KEY");
  if (!gateSecret || !signingKey || gateSecret.length < 20 || signingKey.length < 32) return reply({ error: "GATE_NOT_CONFIGURED" }, 503);
  if (path === "authorize" && request.method === "POST") {
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const corporateUrl = Deno.env.get("SUPABASE_URL");
    if (!serviceKey || !corporateUrl) return reply({ error: "GATE_NOT_CONFIGURED" }, 503);
    const requestAddress = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await key(signingKey), encoder.encode(requestAddress)));
    const fingerprint = [...signature].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const admin = createClient(corporateUrl, serviceKey, { auth: { persistSession: false } });
    const { data: allowed, error: limitError } = await admin.rpc("pcc_entry_attempt_allowed", { p_fingerprint: fingerprint });
    if (limitError) return reply({ error: "GATE_NOT_CONFIGURED" }, 503);
    if (!allowed) return reply({ error: "ENTRY_RATE_LIMITED" }, 429);
    if (Number(request.headers.get("Content-Length") || 0) > 1024) return reply({ error: "REQUEST_TOO_LARGE" }, 413);
    let passphrase: unknown;
    try { passphrase = (await request.json()).passphrase; } catch { return reply({ error: "INVALID_REQUEST" }, 400); }
    if (typeof passphrase !== "string" || passphrase.length > 256 || !await equalSecrets(passphrase, gateSecret)) {
      return reply({ error: "ENTRY_DENIED" }, 401);
    }
    return reply({ session: await issue(signingKey), expires_in: 600 }, 200);
  }
  if (path === "renew" && request.method === "POST") {
    const entry = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!await valid(entry, signingKey)) return reply({ error: "ENTRY_REQUIRED" }, 401);
    return reply({ session: await issue(signingKey), expires_in: 600 }, 200);
  }
  if (path === "authorize-private" && request.method === "POST") {
    const entry = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!await valid(entry, signingKey)) return reply({ error: "ENTRY_REQUIRED" }, 401);
    const corporateUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!corporateUrl || !serviceKey) return reply({ error: "PRIVATE_IDENTITY_NOT_CONFIGURED" }, 503);
    const individual = (request.headers.get("X-PCC-Individual-Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!individual) return reply({ error: "INDIVIDUAL_SIGN_IN_REQUIRED" }, 401);
    const admin = createClient(corporateUrl, serviceKey, { auth: { persistSession: false } });
    const { data, error } = await admin.auth.getUser(individual);
    if (error || !data.user || !data.user.email_confirmed_at) return reply({ error: "FOUNDER_IDENTITY_REQUIRED" }, 403);
    const { data: authorized, error: bindingError } = await admin.rpc("pcc_founder_private_subject", { p_subject: data.user.id });
    if (bindingError) return reply({ error: "PRIVATE_IDENTITY_NOT_CONFIGURED" }, 503);
    if (authorized !== true) return reply({ error: "FOUNDER_IDENTITY_REQUIRED" }, 403);
    return reply({ session: await issueFounderPrivate(signingKey, data.user.id), expires_in: 1800 }, 200);
  }
  if (path === "founder-decision-identity" && request.method === "POST") {
    const entry = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!await valid(entry, signingKey)) return reply({ error: "ENTRY_REQUIRED" }, 401);
    const corporateUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const publishable = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    if (!corporateUrl || !serviceKey || !publishable) return reply({ error: "PRIVATE_IDENTITY_NOT_CONFIGURED" }, 503);
    const admin = createClient(corporateUrl, serviceKey, { auth: { persistSession: false } });
    const individual = (request.headers.get("X-PCC-Individual-Authorization") || "").replace(/^Bearer\s+/i, "");
    if (Number(request.headers.get("Content-Length") || 0) > 4096) return reply({ error: "REQUEST_TOO_LARGE" }, 413);
    let intent: unknown;
    try { const raw = await request.text(); if (raw.length > 4096) return reply({ error: "REQUEST_TOO_LARGE" }, 413); intent = JSON.parse(raw); }
    catch { return reply({ error: "INVALID_REQUEST" }, 400); }
    const result = await verifyFounderDecisionIdentity({
      individual, intent, issuer: corporateUrl + "/auth/v1", now: Date.now(),
      onDiagnostic: (code: string) => console.info("PCC_FOUNDER_IDENTITY_CHECK", code),
      getUser: async (jwt: string) => { const {data,error} = await admin.auth.getUser(jwt); return error ? null : data.user; },
      checkSession: async (subject: string, session: string) => {
        const individualClient = createClient(corporateUrl, publishable, {auth:{persistSession:false,autoRefreshToken:false},global:{headers:{Authorization:"Bearer "+individual}}});
        const {data,error} = await individualClient.rpc("pcc_founder_decision_session_active_v1");
        return !error && data === true;
      }
    });
    return reply(result.body, result.status);
  }
  const isReadRoute = request.method === "GET" && ["snapshot", "mission"].includes(path || "");
  const isNaceAgendaRoute = request.method === "GET" && path === "nace-agenda";
  const isCommandBeaconRoute = request.method === "POST" && path === "command-beacon";
  const isTaskCommandRoute = request.method === "POST" && path === "task-command";
  const isWorkerProvisionRoute = request.method === "POST" && path === "worker-provision";
  const isWorkerCommandRoute = request.method === "POST" && path === "worker-command";
  const isMeetingDraftRoute = request.method === "POST" && path === "war-room-draft";
  const isMeetingCancelRoute = request.method === "POST" && path === "war-room-cancel-draft";
  const isMeetingReadRoute = request.method === "GET" && path === "war-room-meeting";
  const isAttentionReadRoute = request.method === "GET" && path === "officer-attention";
  const isAttentionAckRoute = request.method === "POST" && path === "officer-attention-ack";
  if (!isReadRoute && !isNaceAgendaRoute && !isCommandBeaconRoute && !isTaskCommandRoute && !isWorkerProvisionRoute && !isWorkerCommandRoute && !isMeetingDraftRoute && !isMeetingCancelRoute && !isMeetingReadRoute && !isAttentionReadRoute && !isAttentionAckRoute) return reply({ error: "ROUTE_NOT_FOUND" }, 404);
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!await valid(token, signingKey)) return reply({ error: "ENTRY_REQUIRED" }, 401);
  if (isAttentionReadRoute || isAttentionAckRoute) {
    const privateToken = request.headers.get("X-PCC-Founder-Session") || "";
    const subject = await founderPrivateSubject(privateToken, signingKey);
    if (!subject) return reply({ error: "INDIVIDUAL_SIGN_IN_REQUIRED" }, 401);
    const corporateUrl = Deno.env.get("SUPABASE_URL"), serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!corporateUrl || !serviceKey) return reply({ error: "PRIVATE_IDENTITY_NOT_CONFIGURED" }, 503);
    const verifier = createClient(corporateUrl, serviceKey, { auth: { persistSession: false } });
    const { data: authorized, error: bindingError } = await verifier.rpc("pcc_founder_private_subject", { p_subject: subject });
    if (bindingError) return reply({ error: "PRIVATE_IDENTITY_NOT_CONFIGURED" }, 503);
    if (authorized !== true) return reply({ error: "INDIVIDUAL_SIGN_IN_REQUIRED" }, 401);
  }
  const corporateUrl = Deno.env.get("SUPABASE_URL");
  const publishable = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const password = Deno.env.get("PCC_MACHINE_AUTH_PASSWORD");
  if (!corporateUrl || !publishable || !password) return reply({ error: "MACHINE_AUTH_NOT_CONFIGURED" }, 503);
  const expectedSubject = "d95ef35a-b6bc-4133-a8ff-0ee618b2b665";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!serviceKey) return reply({ error: "MACHINE_AUTH_NOT_CONFIGURED" }, 503);
  const admin = createClient(corporateUrl, serviceKey, { auth: { persistSession: false } });
  if (isNaceAgendaRoute || isCommandBeaconRoute || isTaskCommandRoute || isWorkerCommandRoute || isWorkerProvisionRoute) {
    const individual = (request.headers.get("X-PCC-Individual-Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!individual) return reply({ error: "INDIVIDUAL_FOUNDER_SIGN_IN_REQUIRED" }, 401);
    const { data: individualUser, error: individualError } = await admin.auth.getUser(individual);
    if (individualError || !individualUser.user?.email_confirmed_at) return reply({ error: "FOUNDER_IDENTITY_REQUIRED" }, 403);
    const { data: founder, error: founderError } = await admin.rpc("pcc_founder_private_subject", { p_subject: individualUser.user.id });
    if (founderError || founder !== true) return reply({ error: "FOUNDER_IDENTITY_REQUIRED" }, 403);
  }
  const { data: expected, error: lookupError } = await admin.auth.admin.getUserById(expectedSubject);
  if (lookupError || !expected.user) return reply({ error: "MACHINE_SUBJECT_UNAVAILABLE" }, 503);
  const machineEmail = expected.user.email;
  if (!machineEmail) return reply({ error: "MACHINE_SUBJECT_UNAVAILABLE" }, 503);
  const machine = createClient(corporateUrl, publishable, { auth: { persistSession: false } });
  const { data: login, error: loginError } = await machine.auth.signInWithPassword({ email: machineEmail, password });
  if (loginError || !login.session?.access_token) return reply({ error: "MACHINE_CREDENTIALS_REJECTED" }, 503);
  if (login.user?.id !== expectedSubject) return reply({ error: "MACHINE_IDENTITY_MISMATCH" }, 503);
  if (isNaceAgendaRoute) {
    const { data, error } = await admin.rpc("pcc_nace_corporate_agenda", { p_commander_subject: expectedSubject });
    if (error) return reply({ error: error.code === "42501" ? "COMMAND_AUTHORITY_REQUIRED" : "AGENDA_UNAVAILABLE" }, error.code === "42501" ? 403 : 503);
    return reply(data, 200);
  }
  const client = createClient(corporateUrl, publishable, {
    global: { headers: { Authorization: "Bearer " + login.session.access_token } },
    auth: { persistSession: false },
  });
  if (isAttentionReadRoute) {
    const { data, error } = await admin.rpc("pcc_founder_attention_list");
    if (error) return reply({ error: "OFFICER_ATTENTION_UNAVAILABLE" }, 503);
    return reply({ requests: data, checked_at: new Date().toISOString() }, 200);
  }
  if (isAttentionAckRoute) {
    if (Number(request.headers.get("Content-Length") || 0) > 256) return reply({ error: "REQUEST_TOO_LARGE" }, 413);
    let input: Record<string, unknown>;
    try { input = await request.json(); } catch { return reply({ error: "INVALID_REQUEST" }, 400); }
    if (typeof input.request_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.request_id)) return reply({ error: "INVALID_REQUEST" }, 400);
    const { data, error } = await admin.rpc("pcc_founder_attention_ack", { p_request_id: input.request_id });
    if (error) return reply({ error: "ACKNOWLEDGMENT_UNAVAILABLE" }, 503);
    return reply({ acknowledged: data === true, request_id: input.request_id }, data === true ? 200 : 409);
  }
  if (isMeetingDraftRoute || isMeetingCancelRoute) {
    if (Number(request.headers.get("Content-Length") || 0) > 2048) return reply({ error: "REQUEST_TOO_LARGE" }, 413);
    let input: Record<string, unknown>;
    try { input = await request.json(); } catch { return reply({ error: "INVALID_REQUEST" }, 400); }
    if (isMeetingCancelRoute) {
      const meetingId = input.meeting_id;
      if (typeof meetingId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(meetingId)) return reply({ error: "INVALID_MEETING" }, 400);
      const { data, error } = await admin.rpc("pcc_virtual_war_room_meeting_cancel_draft", {
        p_host_auth_subject: expectedSubject, p_meeting_id: meetingId,
      });
      if (error) return reply({ error: error.code === "42501" ? "DRAFT_CANCEL_AUTHORITY_REQUIRED" : "DRAFT_CANCEL_FAILED" }, error.code === "42501" ? 403 : 409);
      return reply({ cancelled: data === true, meeting_id: meetingId }, 200);
    }
    const mission = input.mission_ref, title = input.title, starts = input.starts_at, ends = input.ends_at;
    if (typeof mission !== "string" || !/^[A-Z0-9][A-Z0-9_-]{0,159}$/.test(mission) ||
        typeof title !== "string" || title.length < 1 || title.length > 200 ||
        typeof starts !== "string" || typeof ends !== "string" ||
        !Number.isFinite(Date.parse(starts)) || !Number.isFinite(Date.parse(ends))) return reply({ error: "INVALID_REQUEST" }, 400);
    const { data, error } = await admin.rpc("pcc_virtual_war_room_meeting_draft", {
      p_host_auth_subject: expectedSubject, p_mission_ref: mission, p_title: title,
      p_starts_at: starts, p_ends_at: ends,
    });
    if (error) return reply({ error: error.code === "42501" ? "MEETING_HOST_AUTHORITY_REQUIRED" : error.code === "22023" ? "INVALID_MEETING_DATES_OR_TITLE" : "MEETING_DRAFT_FAILED" }, error.code === "42501" ? 403 : 400);
    return reply({ state: "DRAFT", meeting_id: data, guest_access: "DENIED" }, 201);
  }
  if (isMeetingReadRoute) {
    const meetingId = url.searchParams.get("meeting_id") || "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(meetingId)) return reply({ error: "INVALID_MEETING" }, 400);
    const { data, error } = await admin.rpc("pcc_virtual_war_room_room_view", {
      p_auth_subject: expectedSubject, p_meeting_id: meetingId,
    });
    if (error) return reply({ error: "ROOM_CONTENT_UNAVAILABLE" }, 503);
    if (!data || data.role !== "HOST") return reply({ error: "ROOM_ACCESS_DENIED" }, 403);
    return reply(data, 200);
  }
  if (isWorkerProvisionRoute) {
    if (Number(request.headers.get("Content-Length") || 0) > 1024) return reply({ error: "REQUEST_TOO_LARGE" }, 413);
    let input: { assignment_id?: unknown };
    try { input = await request.json(); } catch { return reply({ error: "INVALID_REQUEST" }, 400); }
    const assignmentId = typeof input.assignment_id === "string" ? input.assignment_id.trim() : "G1-PATRICK-CORP-ENG";
    if (!/^[A-Z0-9][A-Z0-9_-]{0,127}$/.test(assignmentId)) return reply({ error: "ASSIGNMENT_REQUIRED" }, 400);
    const { data, error } = await admin.rpc("pcc_resolve_corporate_worker", { p_assignment_id: assignmentId });
    if (error) return reply({ error: "BOUND_CORPORATE_WORKER_REQUIRED" }, 403);
    return reply({ ok: true, operation: "VERIFY_WORKER_BINDING", assignment_id: data.assignment_id,
      office_id: data.office_id, actor_id: data.actor_id, authority_domain: "CORPORATE" }, 200);
  }
  if (isWorkerCommandRoute) {
    if (Number(request.headers.get("Content-Length") || 0) > 4096) return reply({ error: "REQUEST_TOO_LARGE" }, 413);
    let command: { operation?: unknown; task_id?: unknown; output_summary?: unknown; source_ref?: unknown; digest_sha256?: unknown };
    try { command = await request.json(); } catch { return reply({ error: "INVALID_REQUEST" }, 400); }
    const operation = typeof command.operation === "string" ? command.operation.trim().toUpperCase() : "";
    const normalizedTaskId = typeof command.task_id === "string" ? command.task_id.trim() : "";
    const taskId = /^[0-9a-f-]{36}$/i.test(normalizedTaskId) ? normalizedTaskId : null;
    if (!["CLAIM_TASK", "START_TASK", "SUBMIT_EVIDENCE", "COMPLETE_TASK"].includes(operation) || !taskId) {
      return reply({ error: "WORKER_OPERATION_AND_TASK_ID_REQUIRED" }, 400);
    }
    const { data: route, error: routeError } = await admin.rpc("pcc_resolve_corporate_task_worker", { p_task_id: taskId });
    if (routeError || !route?.worker_subject) return reply({ error: "BOUND_CORPORATE_WORKER_REQUIRED" }, 403);
    const rpc = operation === "CLAIM_TASK" ? "pcc_corporate_worker_command" : "pcc_corporate_worker_execution";
    const params = operation === "CLAIM_TASK" ? {
      p_commander_subject: expectedSubject, p_operation: operation, p_task_id: taskId, p_worker_subject: route.worker_subject,
    } : {
      p_commander_subject: expectedSubject, p_operation: operation, p_task_id: taskId, p_worker_subject: route.worker_subject,
      p_output_summary: typeof command.output_summary === "string" ? command.output_summary.trim() : null,
      p_source_ref: typeof command.source_ref === "string" ? command.source_ref.trim() : null,
      p_digest_sha256: typeof command.digest_sha256 === "string" ? command.digest_sha256.trim().toLowerCase() : null,
    };
    const { data, error } = await admin.rpc(rpc, params);
    if (error) return reply({ error: error.code === "42501" ? "BOUND_WORKER_REQUIRED" : error.message || "WORKER_COMMAND_FAILED" }, error.code === "42501" ? 403 : 409);
    return reply(data, 200);
  }
  if (isCommandBeaconRoute) {
    if (Number(request.headers.get("Content-Length") || 0) > 1024) return reply({ error: "REQUEST_TOO_LARGE" }, 413);
    let command: { operation?: unknown; message?: unknown };
    try { command = await request.json(); } catch { return reply({ error: "INVALID_REQUEST" }, 400); }
    const operation = typeof command.operation === "string" ? command.operation.trim().toUpperCase() : "";
    const message = typeof command.message === "string" ? command.message.trim() : null;
    if (!["SET_ACTIVE", "SET_STANDBY", "ROLLBACK_LAST"].includes(operation)) {
      return reply({ error: "OPERATION_NOT_ALLOWED" }, 400);
    }
    if (operation !== "ROLLBACK_LAST" && (!message || message.length > 240)) {
      return reply({ error: "MESSAGE_REQUIRED" }, 400);
    }
    const { data, error } = await admin.rpc("pcc_corporate_command_beacon", {
      p_auth_subject: expectedSubject,
      p_operation: operation,
      p_message: message,
    });
    if (error) {
      const authorityFailure = error.code === "42501";
      return reply({ error: authorityFailure ? "COMMAND_AUTHORITY_REQUIRED" : error.message || "COMMAND_FAILED" }, authorityFailure ? 403 : 409);
    }
    return reply(data, 200);
  }
  if (isTaskCommandRoute) {
    if (Number(request.headers.get("Content-Length") || 0) > 2048) return reply({ error: "REQUEST_TOO_LARGE" }, 413);
    let command: { operation?: unknown; task_id?: unknown; assignment_id?: unknown; title?: unknown };
    try { command = await request.json(); } catch { return reply({ error: "INVALID_REQUEST" }, 400); }
    const operation = typeof command.operation === "string" ? command.operation.trim().toUpperCase() : "";
    if (!["CREATE_TASK", "HOLD_TASK", "CANCEL_TASK"].includes(operation)) return reply({ error: "OPERATION_NOT_ALLOWED" }, 400);
    const taskId = typeof command.task_id === "string" && /^[0-9a-f-]{36}$/i.test(command.task_id) ? command.task_id : null;
    const assignmentId = typeof command.assignment_id === "string" && /^[A-Z0-9][A-Z0-9_-]{0,127}$/.test(command.assignment_id) ? command.assignment_id : null;
    const title = typeof command.title === "string" ? command.title.trim() : null;
    if (operation === "CREATE_TASK" && (!assignmentId || !title || title.length > 240)) return reply({ error: "ASSIGNMENT_AND_TITLE_REQUIRED" }, 400);
    if (operation !== "CREATE_TASK" && !taskId) return reply({ error: "TASK_ID_REQUIRED" }, 400);
    const { data, error } = await admin.rpc("pcc_corporate_task_command", {
      p_auth_subject: expectedSubject, p_operation: operation, p_task_id: taskId,
      p_assignment_id: assignmentId, p_title: title,
    });
    if (error) {
      const authorityFailure = error.code === "42501";
      return reply({ error: authorityFailure ? "COMMAND_AUTHORITY_REQUIRED" : error.message || "TASK_COMMAND_FAILED" }, authorityFailure ? 403 : 409);
    }
    return reply(data, 200);
  }

  const missionId = url.searchParams.get("mission_id");
  if (path === "mission" && (!missionId || !/^[A-Z0-9][A-Z0-9_-]{0,127}$/.test(missionId))) return reply({ error: "INVALID_MISSION_ID" }, 400);
  const { data, error } = path === "mission"
    ? await client.rpc("pcc_corporate_mission_detail", { p_mission_id: missionId })
    : await client.rpc("pcc_corporate_command_snapshot");
  if (error) return reply({ error: error.code === "42501" ? "PCC_READ_AUTHORITY_REQUIRED" : "CORPORATE_SOURCE_UNAVAILABLE" }, error.code === "42501" ? 403 : 503);
  return reply(data, 200);
});
