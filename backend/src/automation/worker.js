'use strict';
const cron = require('node-cron');
const { check, query, settings, AutomationError } = require('./gateway');
const { importFeeds, loadSources, sources } = require('./feeds');
const { expire } = require('./expiry');

function createWorker(db, ai, handlers = { import:importFeeds, expire }) {
  let tail = Promise.resolve();
  const report = (task, err, source = null) => query(db.from('automation_errors').insert({
    task, source, code:err instanceof AutomationError ? err.code : 'REQUEST_FAILED'
  }));
  async function processRun(run) {
    const { id, task } = run;
    const claimed = await query(db.from('automation_runs').update({ state:'running' })
      .eq('id',id).eq('state','queued').select('id'));
    if (!claimed.length) return;
    let result, state;
    try {
      check(!(await settings(db)).paused,'AUTOMATION_PAUSED',503);
      result = task === 'import'
        ? await handlers[task]({ db, ai, feeds:[
          ...await loadSources(db),
          ...sources().filter(source => source.kind !== 'jobs')
        ], report:(err,source) => report(task,err,source) })
        : await handlers[task]({ db, ai, report:(err,source) => report(task,err,source) });
      state = 'done';
    } catch (err) {
      state = 'failed';
      result = { errors:1 };
      await report(task,err).catch(() => {});
    }
    await query(db.from('automation_runs').update({ state, result, finished_at:new Date().toISOString() }).eq('id',id));
  }
  function schedule(run) {
    tail = tail.then(() => processRun(run)).catch(() => console.error('[Automation] Worker database unavailable'));
  }
  async function enqueue(task) {
    check(Object.hasOwn(handlers,task));
    check(!(await settings(db)).paused,'AUTOMATION_PAUSED',503);
    const run = await query(db.from('automation_runs').insert({task}).select().single());
    schedule(run);
    return run;
  }
  // Single worker deployment. Replaying interrupted work is safe because writes are idempotent.
  async function recover() {
    const rows = await query(db.from('automation_runs').update({state:'queued'})
      .is('finished_at',null).select());
    rows.forEach(schedule);
  }
  function start(internal) {
    recover().catch(() => console.error('[Automation] Cannot recover runs. Verify migration 031.'));
    if (!internal) return [];
    return [['import',process.env.AUTOMATION_IMPORT_CRON || '5 * * * *'],
      ['expire',process.env.EXPIRE_JOBS_CRON || '5 0 * * *']].map(([task,expression]) =>
      cron.schedule(expression, () => enqueue(task).catch(err => {
        if (!['AUTOMATION_PAUSED','DUPLICATE_OR_STALE'].includes(err.code)) {
          console.error('[Automation] Unable to queue ' + task);
        }
      }), { timezone:'Asia/Kolkata', name:'automation-' + task }));
  }
  return { enqueue, report, start, recover, idle:() => tail };
}
module.exports = { createWorker };
