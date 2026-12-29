const test = require('node:test');
const assert = require('node:assert/strict');
const { expire, checkLink } = require('../src/automation/expiry');
const { dayIST } = require('../src/automation/gateway');

test('only 404/410 on approved hosts are dead, even when access is blocked', async () => {
  const probe = status => checkLink('https://example.org/a',['example.org'],async()=>({status}));
  for (const status of [404,410]) assert.equal(await probe(status),'http_'+status);
  for (const status of [403,429,500,503]) await assert.rejects(probe(status));
  for (const status of [200,301,302]) assert.equal(await probe(status),null);
  await assert.rejects(checkLink('https://other.org/a',['example.org'],assert.fail));
  assert.equal(dayIST(Date.parse('2027-01-01T18:30:00Z')),'2027-01-02');
});

test('expiry applies soft updates and defers timeouts without disabling jobs', async () => {
  const writes = [];
  const links = [404,200,0].map((id)=>({id,apply_url:'https://example.org/'+id}));
  const db = { from(table) { return {
    update(payload){ if(table==='jobs') writes.push(payload);this.write=true;return this },
    select(){return this.write ? {data:[{id:1}]} : this}, eq(){return this},lte(){return this},in(){return this},or(){return this},
    order(){return this},limit(){return {data:links}},single(){return {data:{paused:false}}}
  }}};
  const result = await expire({db,hosts:['example.org'],report:async()=>{},read:async url=>{
    const status = Number(url.split('/').pop());
    if (!status) throw Error('timeout');
    return {status};
  }});
  assert.equal(result.updated,2);
  assert.equal(result.offers_expired,1);
  assert.equal(result.errors,1);
  assert.equal(writes[0].deactivated_reason,'deadline');
  assert.equal(writes[1].is_active,false);
  for (const patch of writes.slice(2)) assert.deepEqual(Object.keys(patch),['last_link_checked_at']);
});
