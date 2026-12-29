const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const { cvRoutes, verifiedOrder } = require('../src/automation/cv');

test('disabled CV route makes no AI or database calls', async t => {
  const calls = [];
  const app = express();
  app.use(cvRoutes({enabled:false, ai:async()=>calls.push('ai'),report:async()=>calls.push('log')}));
  const server = app.listen(0,'127.0.0.1');
  t.after(() => server.close());
  await once(server,'listening');
  const result = await fetch('http://127.0.0.1:'+server.address().port+'/tailor',{method:'POST'});
  assert.equal(result.status,503);
  assert.deepEqual(calls,[]);
});

test('CV assist requires consent, minimizes data, enforces IP limit and returns only indexes', async t => {
  const app = express();
  let calls = 0;
  app.use(express.json(), cvRoutes({ enabled:true, limit:3, report:async()=>{}, ai:async (_,data,validate,signal,schema) => {
    calls++;
    assert.deepEqual(data.projects[0],{id:0,text:'Contact [email]'});
    assert.equal(schema.properties.skills.items.type,'integer');
    assert.equal(schema.properties.projects.maxItems,1);
    return validate({ skills:[1,0], projects:[0] });
  }}));
  const server = app.listen(0,'127.0.0.1');
  t.after(() => server.close());
  await once(server,'listening');
  const post = data => fetch('http://127.0.0.1:'+server.address().port+'/tailor', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data) });
  const input = { skills:['SQL','Go'],projects:['Contact a@example.org'],target:'Go developer',consent:true };
  assert.equal((await post({...input,consent:false})).status,400);
  assert.equal((await post({...input,name:'Private'})).status,400);
  const result = await post(input);
  assert.equal(result.headers.get('cache-control'),'no-store');
  assert.deepEqual(await result.json(),{skills:[1,0],projects:[0]});
  assert.equal((await post(input)).status,429);
  assert.equal(calls,1);
  for (const skills of [[1,1],[0,2],[0,'invented'],[0]]) {
    assert.throws(() => verifiedOrder(input,{skills,projects:[0]}));
  }
});
