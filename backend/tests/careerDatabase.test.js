'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

test('isolated Postgres migrations enforce billing, opt-in, trial, source revisions and a single send',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  const row=async(sql,values=[]) => (await db.query(sql,values)).rows[0];
  const id='11111111-1111-1111-1111-111111111111';
  await db.exec("create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz); create table profiles(id uuid primary key,is_blocked boolean); create role anon; create role authenticated; create role service_role bypassrls;");
  await row("insert into auth.users values ($1,'test@example.com',now())",[id]);
  await row("insert into profiles values ($1,false)",[id]);
  for (const name of ['030_usa_2027','031_career_services']) {
    await db.exec(readFileSync(join(__dirname,'../supabase/migrations/'+name+'.sql'),'utf8'));
  }
  for (const who of ['anon','authenticated']) {
    await db.exec('set role '+who);
    await assert.rejects(row('select * from career_preferences'),/permission denied/);
    await assert.rejects(row('select * from career_billing'),/permission denied/);
    await assert.rejects(row('select career_claim($1,$1,$1,$1,$1,true)',[id]),/permission denied/);
    await db.exec('reset role');
  }
  await db.exec('set role service_role');
  const job=await row("insert into career_openings (board,external_id,company,title,role,url,city,mode,skills,closes_at,active,permitted,submission_allowed) values ('partner','1','Test','Analyst','Analyst','https://example.com/1','US','Remote',array['SQL'],now()+interval '7 days',true,true,true) returning *");
  const save=async name=>{
    await row('select career_register($1,$2)',[id,{name}]);
    return row('select * from career_students where user_id=$1',[id]);
  };
  const student=await save('Student');
  const configure=async(mode,studentId=student.revision)=>{
    const settings={mode,board:'partner',first:'Test',last:'Student',email:'test@example.com',approved:true};
    assert.equal((await row('select career_configure($1,$2,$3) ok',[id,studentId,settings])).ok,true);
    return (await row('select * from career_preferences where user_id=$1',[id])).revision;
  };
  const claim=async(v,manual=false)=>(await row('select career_claim($1,$2,$3,$4,$5,$6) as token',
    [id,job.id,student.revision,job.revision,v,manual])).token;
  const review=async(s,choice)=>(await row('select career_review($1,$2,$3,$4,$5) ok',[id,job.id,s.revision,job.revision,choice])).ok;
  const v=await configure('review');
  assert.equal(await claim(v),null);
  await configure('off');
  assert.equal(await claim(v,true),null);
  const auto=await configure('auto');
  await review(student,'skipped');
  assert.equal(await claim(auto),null);
  await review(student,'review');
  assert.ok(await claim(auto));
  assert.equal(await claim(auto,true),null);
  const next=await save('Changed');
  assert.notEqual(next.revision,student.revision);
  assert.deepEqual(next.started_at,student.started_at);
  assert.equal(await review(student,'ready'),false);
  await db.exec("reset role; update career_students set started_at=now()-interval '168 hours';set role service_role;");
  assert.equal(await review(next,'ready'),false);
  const checkout=async plan=>(await row("select career_checkout($1,$2,'cus_test') session",[id,plan])).session;
  const key=await checkout('week');
  assert.ok(key);
  assert.equal(await checkout('week'),key);
  assert.equal(await checkout('month'),null);
  const paid={plan:'week',checkout:key,customer:'cus_test',subscription:'sub_test',status:'active',until:new Date(Date.now()+86400000).toISOString(),cancel:false};
  const bill=async()=>row('select * from career_billing where user_id=$1',[id]);
  const commit=async(event,version,state)=>(await row('select career_reconcile($1,$2,$3,$4) ok',[event,id,version,state])).ok;
  const revision=(await bill()).revision;
  assert.ok(await commit('paid',revision,paid));
  assert.ok(await commit('paid',revision,paid));
  assert.equal(await review(next,'ready'),true);
  const failed={...paid,status:'past_due',until:null};
  assert.equal(await commit('failed',revision,failed),false);
  assert.ok(await commit('failed',(await bill()).revision,failed));
  assert.equal(await review(next,'ready'),false);
  assert.equal((await row('select count(*)::int n from career_stripe_events')).n,2);
  const updated=await row('update career_openings set permitted=false returning revision');
  assert.notEqual(updated.revision,job.revision);
});
