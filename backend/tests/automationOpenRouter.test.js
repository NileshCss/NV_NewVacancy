const test = require('node:test');
const assert = require('node:assert/strict');
const {createGateway} = require('../src/automation/gateway');
const cfg = {provider:'openrouter',model:'prime-intellect/intellect-4:free'};

function fixture(t) {
  const old = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'fake-openrouter-test-key';
  t.after(() => {
    if (old === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = old;
  });
  const calls = [], logs = [], responses = [];
  t.mock.method(console,'info',(...args)=>logs.push(args));
  t.mock.method(globalThis,'fetch',async (request,init) => {
    const req = new Request(request,init);
    calls.push({url:req.url, auth:req.headers.get('authorization'), body:await req.json()});
    return responses.shift();
  });
  let reserved = 0, clock = 0;
  const gateway = createGateway({readSettings:()=>cfg,reserve:()=>++reserved,
    now:()=>clock,wait:ms=>{clock+=ms}});
  return {calls,logs,responses,ask:schema=>gateway('Rank', {secret:'private'}, r=>r.index,undefined,schema),
    reserved:()=>reserved, clock:()=>clock};
}

function stream(finish = 'stop') {
  const chunk = data => 'data: ' + JSON.stringify({id:'gen-123',model:cfg.model,
    object:'chat.completion.chunk',created:1234567890,...data}) + '\n\n';
  const delta = (content,reason) => chunk({choices:[{index:0,delta:{content},finish_reason:reason}]});
  return new Response(delta('{"ind',null) + delta('ex":2}',finish) +
    chunk({choices:[],usage:{completion_tokens:16,prompt_tokens:12,total_tokens:28,
      completion_tokens_details:{reasoning_tokens:9}}}) + 'data: [DONE]\n\n',
    {headers:{'Content-Type':'text/event-stream'}});
}

test('OpenRouter SDK pins the requested free endpoint and only logs final usage',async t=>{
  const f = fixture(t);
  f.responses.push(stream());
  const schema = {type:'object',properties:{index:{type:'integer'}},required:['index'],additionalProperties:false};
  assert.equal(await f.ask(schema),2);
  assert.equal(f.calls.length,1);
  const {url,auth,body} = f.calls[0];
  assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(auth,'Bearer fake-openrouter-test-key');
  assert.equal(body.model,cfg.model);
  assert.equal(body.stream,true);
  assert.deepEqual(body.provider,{allow_fallbacks:false,only:['primeintellect/mxfp8']});
  assert.equal(body.response_format.type,'json_schema');
  assert.equal(body.response_format.json_schema.strict,true);
  assert.deepEqual(body.response_format.json_schema.schema,schema);
  assert.deepEqual(f.logs,[['[OpenRouter] Reasoning tokens',9]]);
});

test('OpenRouter rejects incomplete output and counts each 429 retry once',async t=>{
  const f = fixture(t);
  f.responses.push(Response.json({error:{message:'limit',code:429}},{status:429,headers:{'retry-after':'5'}}),stream('length'));
  await assert.rejects(f.ask(),/INCOMPLETE_AI_OUTPUT/);
  assert.equal(f.reserved(),2);
  assert.equal(f.calls.length,2);
  assert.equal(f.clock(),5000);
});
test('missing credentials do not spend quota or fall back to another provider',async t=>{
  const f = fixture(t);
  delete process.env.OPENROUTER_API_KEY;
  await assert.rejects(f.ask(),/MISSING_OPENROUTER_KEY/);
  assert.equal(f.reserved(),0);
  assert.equal(f.calls.length,0);
});
