'use strict';
const { read, own, notice } = require('./storage');
const documents = import('../../../shared/resume.mjs');
const rules = import('../../../shared/career.mjs');
const base = 'https://boards-api.greenhouse.io/v1/boards/';

function partners(env = process.env) {
  const map = new Map();
  const rows = JSON.parse(env.CAREER_BOARDS || '[]');
  for (const row of rows) {
    if (!/^[a-z0-9_-]{1,70}$/.test(row.token) || typeof row.company !== 'string' || !row.company.trim() || row.listingPermission !== true) continue;
    const key = env['CAREER_GH_KEY_' + row.token.toUpperCase()];
    map.set(row.token,{ ...row, key: env.CAREER_PARTNER_TEST === 'true' &&
      row.testBoard === true && row.submissionPermission === true ? key : undefined });
  }
  return map;
}

function attributes(board, posting) {
  // Use an operator-reviewed catalog or explicit employer-supplied metadata, never infer eligibility.
  const metadata = new Map((posting.metadata || []).map(item => [item.name,item.value]));
  let explicit = board.jobs?.[String(posting.id)];
  if (!explicit && board.metadata === true) {
    explicit = Object.fromEntries(['country','year','role','skills','degrees','zip','mode','start','close','apply']
      .map(k => [k,metadata.get('nv_' + k)]));
  }
  return explicit;
}

function listing(board, post, now = Date.now()) {
  const info = attributes(board,post);
  if (!info || info.country !== 'US' || String(info.year) !== '2027' ||
    !Number.isSafeInteger(post.id) || post.id <= 0 || !post.title?.trim() ||
    !info.role?.trim() || !Array.isArray(info.skills) || !info.skills.length || info.skills.length > 50 ||
    !info.skills.every(x => typeof x === 'string' && x.trim()) ||
    !Array.isArray(info.degrees) || !info.degrees.every(x => typeof x === 'string' && x.trim()) ||
    !['Remote','Hybrid','On-site'].includes(info.mode) || !post.location?.name ||
    (info.mode !== 'Remote' && !/^\d{5}$/.test(info.zip)) ||
    !/^20\d\d-\d\d-\d\d$/.test(info.start) || !Number.isFinite(Date.parse(info.start)) ||
    new Date(info.start).toISOString().slice(0,10) !== info.start ||
    !/(Z|[+-]\d\d:\d\d)$/.test(info.close) || !(Date.parse(info.close) > now) ||
    !Number.isFinite(Date.parse(post.updated_at))) return null;
  let url;
  try { url = new URL(post.absolute_url); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password ||
      !['boards.greenhouse.io','job-boards.greenhouse.io',board.careersHost].includes(url.hostname)) return null;
  return {
    board:board.token, external_id:String(post.id), company:board.company, url:url.href, title:post.title,
    city:post.location.name, role:info.role, skills:[...new Set(info.skills.map(s=>s.trim()))],
    degrees:info.degrees, mode:info.mode, zip:info.mode === 'Remote' ? null : info.zip,
    start_date:info.start, closes_at:info.close, source_updated:post.updated_at,
    active:true, permitted:true, submission_allowed:!!board.key && info.apply === true
  };
}

async function get(path, send) {
  const response = await send(base + path,{ redirect:'error',signal:AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('Board unavailable');
  return response.json();
}

async function sync(db, board, send = fetch) {
  const feed = await get(board.token+'/jobs',send);
  if (!Array.isArray(feed.jobs) || !feed.jobs.every(p => p && Number.isSafeInteger(p.id)) ||
      (feed.meta?.total != null && feed.meta.total !== feed.jobs.length)) throw new Error('Incomplete feed');
  const records = feed.jobs.map(post => listing(board,post)).filter(Boolean);
  const { degrees } = await rules;
  if (records.some(row => !row.degrees.every(d => degrees.includes(d)))) throw new Error('Unknown qualification');
  const seen = new Set(records.map(item=>item.external_id));
  if (records.length) await read(db.from('career_openings').upsert(records, {onConflict:'board,external_id'}));
  // Never close the whole board based on a failed, empty or partial response.
  if (feed.jobs.length && feed.meta?.total === feed.jobs.length) {
    const previous = await read(db.from('career_openings').select('id,external_id').eq('board',board.token).eq('active',true));
    const closed = previous.filter(row=>!seen.has(row.external_id)).map(row=>row.id);
    if (closed.length) await read(db.from('career_openings').update({active:false,submission_allowed:false}).in('id',closed));
  }
  return records.length;
}

function supportedForm(post) {
  if (!Array.isArray(post.questions) || ['location_questions','compliance','demographic_questions','data_compliance']
    .some(k=>post[k] && Object.keys(post[k]).length)) return false;
  const required = ['email','first_name','last_name','resume_text'];
  const permitted = new Set([...required,'resume','phone']);
  const fields = new Set();
  for (const q of post.questions) {
    if (!Array.isArray(q.fields) || !q.fields.length || q.fields.some(f => !permitted.has(f.name))) return false;
    if (q.fields.length > 1 && !q.fields.every(f => ['resume','resume_text'].includes(f.name))) return false;
    if (q.required && !q.fields.some(f=>required.includes(f.name))) return false;
    q.fields.forEach(f=>fields.add(f.name));
  }
  return required.every(key=>fields.has(key));
}

function canSend(job, pref, manual) {
  return !!(job && job.decision !== 'skipped' && !job.attempt && job.canApply &&
    pref && pref.board === job.board && pref.mode !== 'off' &&
    (manual || (pref.mode === 'auto' && job.decision === 'review' && job.role && job.missing.length === 0)));
}

async function apply(db, boards, userId, state, job, manual, send = fetch) {
  const board = boards.get(job?.board);
  if (!state.access || !board?.key || !canSend(job,state.preferences,manual)) return false;
  const pref = await own(db,'career_preferences',userId);
  if (pref?.revision !== state.preferences.revision || !canSend(job,pref,manual)) return false;
  const path = board.token+'/jobs/'+job.externalId;
  const form = await get(path+'?questions=true',send);
  const fresh = listing(board,form);
  if (!fresh?.submission_allowed || fresh.external_id !== job.externalId ||
      Date.parse(fresh.source_updated) !== Date.parse(job.sourceUpdated) || fresh.title !== job.title ||
      fresh.company !== job.company || fresh.mode !== job.mode || fresh.url !== job.url ||
      Date.parse(fresh.closes_at) !== Date.parse(job.closes_at) || fresh.start_date !== job.start_date ||
      fresh.skills.length !== job.found.length + job.missing.length ||
      fresh.skills.some(skill => ![...job.found,...job.missing].includes(skill)) ||
      !supportedForm(form)) {
    await notice(db,userId,'manual:'+job.revision,'Finish on the employer site · '+job.title,job.id);
    return false;
  }
  const { resume } = await documents;
  const payload = { first_name:pref.first_name, last_name:pref.last_name,
    email:pref.approved_email, resume_text:resume(state.profile,pref.approved_email) };
  const token = await read(db.rpc('career_claim',{ candidate:userId, opening:job.id, student_version:state.revision,
    opening_version:job.revision,consent_version:pref.revision,manual }));
  if (!token) return false;
  // After this boundary never retry automatically, even if the request timed out.
  let receipt = null;
  try {
    const response = await send(base+path,{method:'POST',redirect:'error',signal:AbortSignal.timeout(18000),
      headers:{ 'Content-Type':'application/json', Authorization:'Basic '+Buffer.from(board.key+':').toString('base64') },
      body:JSON.stringify(payload) });
    if (response.ok) {
      const result = await response.json().catch(()=>({}));
      const reference = result.application_id || result.id || response.headers?.get('x-request-id');
      if (reference && /^[\w-]{1,128}$/.test(String(reference))) receipt = String(reference);
    }
  } catch { /* The employer may already have received it. */ }
  await read(db.from('career_attempts').update({status:receipt?'submitted':'uncertain',receipt}).eq('id',token));
  await notice(db,userId,'result:'+token,(receipt?'Test submission confirmed · ':'Check with employer before retrying · ')+job.title,job.id);
  return true;
}
module.exports = { partners, listing, supportedForm, canSend, apply, sync };
