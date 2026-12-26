'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const payment=require('../src/career/billing');
const { listing, partners, supportedForm, apply, canSend, sync }=require('../src/career/partners');
const { suggest }=require('../src/career/coach');
const { processStudent }=require('../src/career/worker');
const express=require('express');

const posting={
  id:4,title:'Analyst',location:{name:'Remote, US'},absolute_url:'https://job-boards.greenhouse.io/college/jobs/4',
  updated_at:'2026-06-01T00:00:00Z',
  questions:['first_name','last_name','email','resume_text'].map(name=>({required:true,fields:[{name}]}))
};
const info={country:'US',year:'2027',role:'Analyst',skills:['SQL'],degrees:[],mode:'Remote',
  start:'2027-06-01',close:'2099-04-10T23:59:59-04:00',apply:true};
const board={token:'college',company:'Test',listingPermission:true,submissionPermission:true,testBoard:true,jobs:{4:info}};
const registry=partners({CAREER_BOARDS:JSON.stringify([board]),CAREER_PARTNER_TEST:'true',CAREER_GH_KEY_COLLEGE:'test-only'});
const pref={mode:'auto',revision:'abc',board:'college',approved_email:'student@example.com',first_name:'Test',last_name:'Student'};
const job={mode:'Remote',url:posting.absolute_url,closes_at:info.close,start_date:info.start,id:'job',title:'Analyst',externalId:'4',sourceUpdated:posting.updated_at,company:'Test',
  revision:'job-v1',board:'college',decision:'review',role:true,found:['SQL'],missing:[],canApply:true};
const profile={role:'Analyst',degree:'Bachelor',month:5,major:'Economics',name:'Test Student',skills:['Excel','SQL'],
  school:'Example College',highlights:'Led campus tour.\nUsed SQL in a class project.'};
const state={profile,access:true,revision:'abc',preferences:pref,jobs:[job],billing:{},trial:{ends:'2099-01-01'}};
const response=value=>({ok:true,json:async()=>value});

test('only explicitly permitted US 2027 roles with a deadline can be listed and board keys stay server-side',()=>{
  assert.equal(partners({CAREER_BOARDS:JSON.stringify([{...board,listingPermission:false}])}).size,0);
  const row=listing(registry.get('college'),posting);
  assert.equal(row.submission_allowed,true);
  assert.equal(JSON.stringify(row).includes('test-only'),false);
  assert.equal(listing(board,posting).submission_allowed,false);
  for (const change of [{country:'UK'},{year:2026},{close:'2099-03-01'},{skills:[]},{mode:'Hybrid'}]) {
    assert.equal(listing({...board,jobs:{4:{...info,...change}}},posting),null);
  }
  assert.equal(listing(board,{...posting,absolute_url:'https://untrusted.example/test'}),null);
});

test('failed or partial feeds cannot close jobs', async()=>{
  const db={from(){throw Error('unexpected database mutation');}};
  await assert.rejects(sync(db,board,async()=>({ok:false})),/unavailable/);
  await assert.rejects(sync(db,board,async()=>response({jobs:[],meta:{total:2}})),/Incomplete/);
  assert.equal(await sync(db,board,async()=>response({jobs:[],meta:{total:0}})),0);
});

test('unknown questions, declarations and missing skills stop automatic submission',()=>{
  assert.ok(supportedForm(posting));
  assert.ok(!supportedForm({...posting,questions:[...posting.questions,{required:true,fields:[{name:'phone'}]}]}));
  for (const field of ['location_questions','compliance','data_compliance','demographic_questions']) {
    assert.ok(!supportedForm({...posting,[field]:[{required:true}]}));
  }
  assert.ok(!canSend({...job,missing:['Python']},pref,false));
  assert.ok(!canSend({...job,decision:'ready'},pref,false));
  assert.ok(!canSend(job,{...pref,mode:'review'},false));
  assert.ok(canSend(job,{...pref,mode:'review'},true));
  assert.ok(!canSend(job,{...pref,mode:'off'},true));
});

function mockDb() {
  const history=[];
  let claimed=false;
  const db={
    history,
    rpc(name) { assert.equal(name,'career_claim'); if (claimed) return {data:null}; claimed=true; return {data:'token'}; },
    from(table) {
      return {
        select(){return this;},eq(){return this;},maybeSingle(){return {data:pref};},
        update(update){history.push(update);return this;},
        upsert(item){history.push(item);return {select:()=>({data:[item]})};}
      };
    }
  };
  return db;
}

test('revalidate the form, send only approved details once and quarantine a timeout or missing receipt',async()=>{
  for (const kind of ['success','timeout','unknown']) {
    const db=mockDb();
    let sends=0;
    const transport=async(url,opts)=>{
      if (opts.method!=='POST') return response(posting);
      sends++;
      assert.deepEqual(Object.keys(JSON.parse(opts.body)).sort(),['email','first_name','last_name','resume_text']);
      if (kind==='timeout') throw Error('Timed out');
      return response(kind==='success'?{application_id:1234}:{});
    };
    assert.equal(await apply(db,registry,'student',state,job,false,transport),true);
    assert.equal(await apply(db,registry,'student',state,job,false,transport),false);
    assert.equal(sends,1);
    assert.equal(db.history[0].status,kind==='success'?'submitted':'uncertain');
  }
  const db=mockDb();
  assert.equal(await apply(db,registry,'student',state,job,false,async()=>response({...posting,questions:[]})),false);
  assert.match(db.history[0].message,/employer site/);
  assert.equal(await apply(db,registry,'student',{...state,access:false},job,true,()=>assert.fail('expired')),false);
});

test('alerts require opt-in, a verified address and new events',async()=>{
  const db=mockDb();
  const sent=[];
  db.auth={admin:{getUserById:async()=>({data:{user:{email:'test@example.com',email_confirmed_at:'2026-01-01'}}})}};
  const services={mail:email=>sent.push(email)};
  const input=alerts=>({...state,preferences:{...pref,mode:'off',alerts}});
  await processStudent(db,services,'student',input(false));
  assert.equal(sent.length,0);
  await processStudent(db,services,'student',input(true));
  assert.deepEqual(sent,['test@example.com']);
  db.from=()=>({upsert:()=>({select:()=>({data:[]})})});
  await processStudent(db,services,'student',input(true));
  assert.equal(sent.length,1);
});

test('model suggestions only reorder evidence, reject injected claims and fall back when offline',async()=>{
  const ai=async ranking=>suggest(profile,job,{CAREER_OLLAMA:'true'},async(url,options)=>{
    assert.doesNotMatch(options.body,/Test Student|Example College/);
    return response({message:{content:JSON.stringify(ranking)}});
  });
  const good=await ai({skills:[1],projects:[1],fake:'PhD'});
  assert.equal(good.source,'ollama');
  assert.deepEqual(good.profile.skills,['SQL','Excel']);
  assert.match(good.profile.highlights,/^Used SQL/);
  assert.doesNotMatch(JSON.stringify(good),/PhD/);
  assert.equal((await ai({skills:[77]})).source,'skills');
  assert.equal((await suggest(profile,job,{})).source,'skills');
});

const config=payment.settings({CAREER_STRIPE_KEY:'sk_test_example',CAREER_STRIPE_WEBHOOK:'whsec_fixture',
  FRONTEND_URL:'http://localhost:5173',CAREER_PRICE_WEEK:'price_week',CAREER_PRICE_MONTH:'price_month',CAREER_PRICE_YEAR:'price_year'});
const price={id:'price_week',livemode:false,currency:'usd',unit_amount:550,recurring:{interval:'week',interval_count:1,usage_type:'licensed'},active:true};
const sub={id:'sub_id',livemode:false,customer:'cus_fixture',metadata:{nv_plan:'week',nv_checkout:'check'},
  status:'active',latest_invoice:{status:'paid',amount_paid:550,currency:'usd'},items:{data:[{price,quantity:1,current_period_end:2000000000}]}};

test('billing rejects live keys, mismatched intervals and unpaid subscriptions',()=>{
  assert.equal(payment.settings({CAREER_STRIPE_KEY:'sk_live_example'}),null);
  assert.equal(payment.priceOK(config,'month',price),false);
  assert.equal(payment.priceOK(config,'week',{...price,unit_amount:549}),false);
  assert.ok(payment.snapshot(config,sub).until);
  assert.equal(payment.snapshot(config,{...sub,latest_invoice:{status:'open'}}).until,null);
  assert.equal(payment.snapshot(config,{...sub,status:'past_due'}).until,null);
  assert.equal(payment.snapshot(config,{...sub,status:'canceled'}).until,null);
  assert.throws(()=>payment.snapshot(config,{...sub,livemode:true}));
  assert.deepEqual(payment.trialOptions('2026-01-01',Date.parse('2026-01-01')),{});
  assert.equal(payment.trialOptions('2026-01-02',Date.parse('2026-01-01')),null);
  assert.deepEqual(payment.trialOptions('2026-01-08',Date.parse('2026-01-01')),{trial_end:Date.parse('2026-01-08')/1000});
});

test('test checkout keeps the trial end and uses a fixed plan price with a stable idempotency key',async()=>{
  const trialEnd=new Date(Date.now()+7*86400000).toISOString();
  const store={customer:'cus_fixture',checkout_id:'lock',checkout_until:new Date(Date.now()+3900000).toISOString()};
  const db={from(){return {select(){return this;},eq(){return this;},maybeSingle:()=>({data:store})};},rpc:()=>({data:'lock'})};
  const stripe={prices:{retrieve:async()=>price},subscriptions:{list:async()=>({data:[]})},checkout:{sessions:{create:async(args,opts)=>{
    assert.equal(args.subscription_data.trial_end,Math.ceil(Date.parse(trialEnd)/1000));
    assert.equal(args.line_items[0].price,'price_week');
    assert.equal(opts.idempotencyKey,'career-lock');
    return {url:'https://checkout.stripe.com/fixture'};
  }}}};
  assert.equal(await payment.checkout(db,{...config,client:stripe},{id:'student'},'week',trialEnd),'https://checkout.stripe.com/fixture');
  assert.equal(await payment.checkout(db,{...config,client:stripe},{id:'student'},'invalid',trialEnd),null);
});

test('verify raw webhook signature with Stripe SDK and reject tampering or live mode',async t=>{
  const app=express();
  app.post('/',express.raw({type:'application/json'}),payment.webhook({},config));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>server.close());
  const send=async(livemode,tamper)=>{
    const payload=JSON.stringify({id:'evt_fixture',type:'unrelated',data:{object:{}},livemode});
    const signature=config.client.webhooks.generateTestHeaderString({payload,secret:config.secret});
    const result=await fetch('http://127.0.0.1:'+server.address().port,{method:'POST',
      headers:{'content-type':'application/json','stripe-signature':signature},body:payload+(tamper?' ':'')});
    return result.status;
  };
  assert.equal(await send(false,false),200);
  assert.equal(await send(false,true),400);
  assert.equal(await send(true,false),400);
});

test('staging ZIP loader preserves leading zeros and validates every row before a write',()=>{
  const {parseZips}=require('../src/career/loadZips');
  const header='zip,lat,lng\n';
  assert.deepEqual(parseZips(header+'02108,42.35,-71.06'),[{zip:'02108',lat:42.35,lng:-71.06}]);
  for (const rows of ['2108,0,0','02108,0,0\n02108,0,0','02108,91,0','02108,42,abc']) {
    assert.throws(()=>parseZips(header+rows));
  }
});
