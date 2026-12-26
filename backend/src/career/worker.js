'use strict';
const { read, notice } = require('./storage');
const { sync, apply, canSend } = require('./partners');

function mailer(env=process.env) {
  if (!env.CAREER_SMTP_URL?.startsWith('smtps://') || !env.CAREER_MAIL_FROM || !env.FRONTEND_URL) return null;
  const smtp = require('nodemailer').createTransport(env.CAREER_SMTP_URL);
  return address => smtp.sendMail({from:env.CAREER_MAIL_FROM,to:{address},subject:'NewVacancy student update',
    text:'Your matches, review inbox or subscription have an update. Open '+new URL('/us-2027',env.FRONTEND_URL).href});
}

async function processStudent(db,services,userId,state) {
  const pref = state.preferences;
  let updated = false;
  const reminder = state.billing.until || state.trial.ends;
  const left = Date.parse(reminder) - Date.now();
  if (left > 0 && left <= 48*3600000) {
    const message = state.billing.renewing ? 'Upcoming renewal · ' : 'Access ends soon · ';
    updated = await notice(db,userId,'remind:'+reminder+state.billing.renewing,message+new Date(reminder).toUTCString());
  }
  for (const job of state.jobs) {
    if (job.attempt || job.decision !== 'review') continue;
    if (state.access && canSend(job,pref,false)) {
      try {
        if (await apply(db,services.boards,userId,state,job,false)) { updated = true; continue; }
      } catch { /* keep it in the approval inbox */ }
    }
    const fresh = await notice(db,userId,'review:'+job.revision,'Review match · '+job.company+' · '+job.title,job.id);
    updated ||= fresh;
  }
  if (updated && pref.alerts && services.mail) {
    const auth = await db.auth.admin.getUserById(userId);
    const account = auth.data?.user;
    if (account?.email_confirmed_at && account.email) await services.mail(account.email);
  }
}

function start(db,services,workspace) {
  if (process.env.CAREER_WORKER !== 'true') return;
  let busy=false;
  const tick = async () => {
    if (busy) return;
    busy=true;
    try {
      for (const board of services.boards.values()) {
        try { await sync(db,board); } catch { console.warn('[career] Could not refresh partner feed'); }
      }
      await read(db.from('career_attempts').update({status:'uncertain'}).eq('status','sending')
        .lt('created_at',new Date(Date.now()-10*60000).toISOString()));
      for (let offset=0; ; offset+=100) {
        const students = await read(db.from('career_students').select('user_id').order('user_id').range(offset,offset+99));
        for (const { user_id:id } of students) {
          try {
            const account = await read(db.from('profiles').select('is_blocked').eq('id',id).maybeSingle());
            if (account?.is_blocked === false) await processStudent(db,services,id,await workspace(db,id,services));
          } catch { console.warn('[career] Could not process student update'); }
        }
        if (students.length<100) break;
      }
    } catch { console.warn('[career] Worker unavailable'); }
    finally { busy=false; }
  };
  void tick();
  setInterval(tick,5*60000).unref();
}
module.exports = { start, processStudent, mailer };
