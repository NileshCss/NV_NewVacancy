'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { automation, settingsPatch, sourcePatch } = require('../src/automation/routes');
const { createWorker } = require('../src/automation/worker');
const { validateJob } = require('../src/automation/manualJob');
process.env.SUPABASE_URL = 'https://example.invalid';
process.env.SUPABASE_SERVICE_KEY = 'mock';
process.env.SUPABASE_ANON_KEY = 'mock';
const auth = require('../src/middleware/rbac');

test('real RBAC middleware protects automation and super-admin controls with mocked login', async t => {
  const app = express();
  const db = {from:table => ({
    select(){return this}, eq(){return this}, update(patch){this.patch=patch;return this},
    single(){return {data:this.patch || {paused:false}}},
    maybeSingle(){return {data:table === 'automation_items'?{revision:2}:null}},
    order(){return this},limit(){return {data:[]}},range(){return {data:[]}}
  })};
  t.mock.method(auth.supabaseRegular.auth,'getUser',async token => ({data:{ user:{ id:token,email:'test@example.org' } }}));
  t.mock.method(auth.supabaseAdmin,'from',() => ({
    select(){return this}, eq(_,id){this.id=id;return this},single(){return {data:{role:this.id,is_blocked:this.id==='blocked'}}}
  }));
  const worker = {enqueue:async task => ({task,state:'queued'})};
  const service = automation({auth,db,enabled:true,internal:true,worker});
  app.use(express.json(),service.router);
  app.post('/jobs',auth.requireAdmin,validateJob,(_req,res)=>res.sendStatus(201));
  const server = app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const call = (role,path='',method='GET',body) => fetch('http://127.0.0.1:'+server.address().port+path,{
    method,headers:{'Content-Type':'application/json',Authorization:role?'Bearer '+role:''},
    body:JSON.stringify(body)
  });
  const root = '/admin/automation';
  assert.equal((await call('',root)).status,401);
  assert.equal((await call('user',root)).status,403);
  assert.equal((await call('blocked',root)).status,403);
  assert.equal((await call('admin',root)).status,200);
  assert.equal((await call('admin',root+'/settings','PATCH',{paused:false})).status,403);
  assert.equal((await call('super_admin',root+'/settings','PATCH',{paused:true})).status,200);
  assert.equal((await call('super_admin',root+'/settings','PATCH',{daily_cap:-1})).status,400);
  assert.equal((await call('super_admin',root+'/run/import','POST',{})).status,200);
  assert.equal((await call('admin',root+'/items/'+crypto.randomUUID(),'POST',{decision:'publish',revision:1})).status,409);
  const job = {title:'Data Engineer',organization:'Org',category:'private',apply_url:'https://example.org'};
  assert.equal((await call('admin','/jobs','POST',job)).status,201);
  assert.equal((await call('admin','/jobs','POST',{...job,apply_url:'javascript:void(0)'})).status,400);
  assert.throws(()=>settingsPatch({apiKey:'secret'}));
  assert.throws(()=>settingsPatch({provider:'openrouter',model:'prime-intellect/intellect-4'}));
  assert.equal(settingsPatch({provider:'openrouter',model:'prime-intellect/intellect-4:free'}).provider,'openrouter');
  assert.throws(()=>settingsPatch({auto_publish_jobs:'false'}));
  const source = {name:'Agency feed',category:'govt',format:'rss',url:'https://agency.example/feed',
    terms:'https://agency.example/terms',hosts:['agency.example'],official:true,reuse_allowed:true};
  assert.equal(sourcePatch(source).enabled,undefined);
  assert.throws(()=>sourcePatch({...source,reuse_allowed:false}));
  assert.throws(()=>sourcePatch({...source,url:'http://127.0.0.1/private'}));
  assert.throws(()=>sourcePatch({...source,hosts:['127.0.0.1']}));
});

test('worker recovers interrupted runs, serializes jobs, and refuses paused requests', async t => {
  const previous = process.env.AUTOMATION_SOURCES;
  t.after(() => {
    if (previous === undefined) delete process.env.AUTOMATION_SOURCES;
    else process.env.AUTOMATION_SOURCES = previous;
  });
  const approved = {name:'Example',official:true,reuseAllowed:true,hosts:['example.org'],
    terms:'https://example.org/terms',url:'https://example.org/feed',format:'json'};
  process.env.AUTOMATION_SOURCES = JSON.stringify([
    {...approved,kind:'jobs',category:'private'},
    {...approved,kind:'news',category:'tech'},
    {...approved,kind:'offers',category:'tools'}
  ]);
  let paused = false;
  const jobs = [{id:1,task:'expire',state:'running'}], events = [], errors = [];
  const db = {from:table => ({
    insert(value) {
      if (table==='automation_errors') { errors.push(value); return {data:null}; }
      this.row={...value,id:jobs.length+1,state:'queued'};jobs.push(this.row);return this;
    },
    select(){return this},single(){return {data:this.row||{paused}}},
    order(){return this},
    update(patch){this.patch=patch;return this},
    is(){this.recover=true;return this},
    eq(key,value){this[key]=value;return this},
    then(resolve){
      if(table==='automation_sources')return resolve({data:[]});
      const rows=jobs.filter(r=>this.recover || r.id===this.id);
      rows.forEach(r=>Object.assign(r,this.patch));
      resolve({data:rows});
    }
  })};
  const worker=createWorker(db,null,{
    expire:async()=>{events.push('start');await new Promise(resolve=>setTimeout(resolve,10));events.push('finish');return {}},
    import:async({feeds})=>{events.push(feeds.map(feed=>feed.kind));throw Error('sensitive payload')}
  });
  await worker.recover();
  await worker.enqueue('import');
  await worker.idle();
  assert.deepEqual(events,['start','finish',['news','offers']]);
  assert.deepEqual(jobs.map(j=>j.state),['done','failed']);
  assert.deepEqual(errors,[{task:'import',source:null,code:'REQUEST_FAILED'}]);
  paused=true;
  await assert.rejects(worker.enqueue('expire'),/PAUSED/);
});
