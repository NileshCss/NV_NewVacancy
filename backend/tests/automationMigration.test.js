const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('031 migration, permissions, quota, review and publication on disposable PostgreSQL', {
  skip: !process.env.PGLITE_MODULE
}, async () => {
  const { PGlite } = require(process.env.PGLITE_MODULE);
  const db = new PGlite();
  const sql = name => fs.readFileSync(path.join(__dirname, '../supabase/migrations', name), 'utf8');
  try {
    const base = sql('001_initial_schema.sql');
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table profiles(id uuid primary key);
      create function uuid_generate_v4() returns uuid language sql as 'select gen_random_uuid()';
      ${base.slice(base.indexOf('CREATE TABLE public.jobs'),base.indexOf('CREATE TABLE public.saved_jobs'))}
      ${sql('022_ai_scraper_schema.sql').match(/ALTER TABLE public.jobs[^;]+;/)[0]}
      grant all on jobs,news,affiliates to service_role;`);
    await db.exec(sql('031_ai_automation.sql'));
    await db.exec(sql('032_openrouter_free.sql'));
    await db.exec(sql('033_automation_job_sources.sql'));
    const defaults = (await db.query('select * from automation_settings')).rows[0];
    assert.equal(defaults.provider,'openrouter');
    assert.equal(defaults.model,'prime-intellect/intellect-4:free');
    assert.equal(defaults.paused,true);
    await assert.rejects(db.query("update automation_settings set model='prime-intellect/intellect-4'"), /check constraint/);
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from automation_items'), /permission denied/);
    await assert.rejects(db.query('select * from automation_sources'), /permission denied/);
    await assert.rejects(db.query("select reserve_automation_call('groq','abc')"), /permission denied/);
    await db.exec('reset role; set role service_role');
    const reserve = async () => (await db.query("select reserve_automation_call('openrouter','prime-intellect/intellect-4:free') as ok")).rows[0].ok;
    assert.equal(await reserve(), false);
    await db.exec('update automation_settings set paused=false,daily_cap=1');
    assert.equal(await reserve(), true);
    assert.equal(await reserve(), false);
    for (const [kind, payload, table] of [
      ['jobs',{ title:'Manager',organization:'A',category:'govt' },'jobs'],
      ['news',{ title:'Update',summary:'Report',category:'tech' },'news'],
      ['offers',{ name:'Tool',category:'tools',checked_at:new Date(),is_free_tool:true },'affiliates']
    ]) {
      const { rows: [item] } = await db.query("insert into automation_items(kind,source,source_url,fingerprint,payload) values($1,'Agency','https://example.org','abc',$2) returning *",[kind,JSON.stringify(payload)]);
      const publish = reviewer => db.query("select review_automation_item($1,1,'publish',$2,$3,'abc')",[item.id,JSON.stringify(payload),reviewer]);
      await assert.rejects(publish(null), /disabled/);
      assert.equal((await db.query('select * from ' + table)).rows.length,0);
      await publish(crypto.randomUUID());
      await assert.rejects(publish(crypto.randomUUID()), /Stale/);
      assert.equal((await db.query('select * from ' + table)).rows.length,1);
    }
    const reviewer = crypto.randomUUID();
    await db.exec("insert into automation_items(kind,source,source_url,fingerprint,payload) values('news','Agency','https://example.org/second','b','{}')");
    const change = (rev,action) => db.query("select review_automation_item(id,$1,$2,'{}'::jsonb,$3,'b') from automation_items where fingerprint='b'",[rev,action,reviewer]);
    await change(1,'save');
    await assert.rejects(change(1,'publish'), /Stale/);
    await change(2,'reject');
    await assert.rejects(change(3,'publish'), /Stale/);
    assert.equal((await db.query('select * from news')).rows.length,1);
    await assert.rejects(db.query("insert into automation_items(kind,source,source_url,fingerprint,payload) values('news','Agency','https://example.org/second','c','{}')"),/unique/);
    await db.exec("update automation_settings set auto_publish_jobs=true");
    await db.exec("insert into automation_items(kind,source,source_url,fingerprint,payload) select 'jobs','Agency','https://example.org/dup','dup',payload from automation_items where kind='jobs'");
    await assert.rejects(db.query("select review_automation_item(id,1,'publish',payload,null,'dup') from automation_items where fingerprint='dup'"),e=>e.code==='23505');
    assert.equal((await db.query('select * from jobs')).rows.length,1);
  } finally { await db.close(); }
});
