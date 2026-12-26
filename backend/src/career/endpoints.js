'use strict';
const { rateLimit } = require('express-rate-limit');
const { read, own } = require('./storage');
const billing = require('./billing');
const { suggest } = require('./coach');
const { apply } = require('./partners');

async function enrich(db, userId, state, services) {
  const [prefs,bill,events,attempts] = await Promise.all([
    own(db,'career_preferences',userId), own(db,'career_billing',userId),
    read(db.from('career_events').select('id,message,created_at,job_id').eq('user_id',userId)
      .order('created_at',{ascending:false}).limit(40)),
    read(db.from('career_attempts').select('job_id,status,receipt,created_at').eq('user_id',userId))
  ]);
  const current = prefs?.student_version === state.revision && services.boards.get(prefs?.board)?.key;
  const paid = bill?.status==='active' && Date.parse(bill.paid_until)>Date.now();
  const access = state.trial.active || paid;
  const byId=new Map(attempts.map(a=>[a.job_id,a]));
  const available=[...services.boards.values()].filter(board=>board.key).map(({token,company})=>({token,company}));
  return { ...state, access, events, attempts,
    jobs:state.jobs.map(job=>({...job,attempt:byId.get(job.id)})),
    preferences:{ mode:current ? prefs.mode : 'off', board:current ? prefs.board : null,
      alerts:!!prefs?.email_alerts, revision:prefs?.revision, first:current ? prefs.first_name : '', last:current ? prefs.last_name : '' },
    features:{ boards:available, alerts:!!services.mail && services.worker, worker:services.worker,
      ai:process.env.CAREER_OLLAMA==='true', billing:!!services.stripe },
    billing:{status:bill?.status || 'none',plan:bill?.plan, until:bill?.paid_until,
      renewing:['trialing','active'].includes(bill?.status) && !bill.cancel_at_end,
      portal:!!bill?.customer, waiting:billing.trialOptions(state.trial.ends)===null }
  };
}

function install(router,db,services,workspace) {
  const load = req => workspace(db,req.user.id,services);
  const conflict = res => res.status(409).json({error:'Refresh your workspace and review your profile, permissions and subscription.'});
  router.post('/resume/suggest',rateLimit({limit:5,windowMs:60000,keyGenerator:req=>req.user.id}),async(req,res)=>{
    const state=await load(req);
    const job=state.jobs.find(j=>j.id===req.body?.id);
    if (!state.access || !job || state.revision!==req.body?.revision) return conflict(res);
    res.json(await suggest(state.profile,job));
  });
  router.put('/automation',async(req,res)=>{
    const {mode,first,last,board,approved,alerts,revision}=req.body||{};
    const settings={mode,alerts:alerts===true};
    if (!['off','auto','review'].includes(mode) || typeof revision!=='string' ||
      (settings.alerts && (!services.mail || !services.worker))) return conflict(res);
    if (mode!=='off') {
      if (approved!==true || !services.boards.get(board)?.key || !req.user.email ||
          (mode==='auto' && !services.worker) ||
          ![first,last].every(s=>typeof s==='string' && s.trim() && s.length<=80 && !/[\r\n]/.test(s))) return conflict(res);
      Object.assign(settings,{board,first:first.trim(),last:last.trim(),approved,email:req.user.email});
    }
    if (!await read(db.rpc('career_configure',{candidate:req.user.id, student_version:revision, settings}))) return conflict(res);
    res.json(await load(req));
  });
  router.post('/applications/:id',async(req,res)=>{
    const state=await load(req);
    const job=state.jobs.find(j=>j.id===req.params.id);
    const body=req.body || {};
    if (!job || body.approved !== true || state.revision!==body.revision || job.revision!==body.jobRevision ||
        state.preferences.revision!==body.consentVersion) return conflict(res);
    if (!await apply(db,services.boards,req.user.id,state,job,true)) {
      return res.status(409).json({error:'Application paused. Review the latest details and any questions on the employer site.'});
    }
    res.json(await load(req));
  });
  router.post('/billing/checkout',async(req,res)=>{
    const state=await load(req);
    if (!services.stripe || !state.profile || req.body?.consent!==true ||
        !Object.hasOwn(billing.plans,req.body?.plan)) return conflict(res);
    const url=await billing.checkout(db,services.stripe,req.user,req.body.plan,state.trial.ends);
    if (!url) return res.status(409).json({error:'Checkout is already pending, a plan exists or the trial is ending. Check billing before trying again.'});
    res.json({url});
  });
  router.post('/billing/portal',async(req,res)=>{
    const bill=await own(db,'career_billing',req.user.id);
    if (!services.stripe || !bill?.customer) return conflict(res);
    const session=await services.stripe.client.billingPortal.sessions.create({
      customer:bill.customer, return_url:services.stripe.home
    });
    res.json({url:session.url});
  });
}
module.exports = { enrich, install };
