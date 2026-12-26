'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isPublicIPv4, parsePublicHttpUrl, resolvePublicTarget } = require('../src/utils/publicHttpUrl');
test('rejects private, loopback, cloud metadata and reserved destinations', () => {
  for (const ip of ['127.0.0.1','10.1.2.3','169.254.169.254','192.168.0.1','100.64.0.1','172.31.0.1','224.1.2.3','203.0.113.42']) assert.equal(isPublicIPv4(ip), false);
  for (const url of ['http://localhost','https://127.0.0.1','https://2130706433','https://[::1]','file:///etc/passwd','https://name:pass@example.org','https://example.org:8443']) assert.throws(() => parsePublicHttpUrl(url));
});
test('rejects mixed public and private DNS records', async () => {
  await assert.rejects(resolvePublicTarget('https://example.org', async () => [{address:'8.8.8.8',family:4},{address:'127.0.0.1',family:4}]));
});
test('pins DNS lookup to validated destination without re-resolution', async () => {
  const target = await resolvePublicTarget('https://example.org', async () => [{address:'8.8.8.8',family:4}]);
  await new Promise((resolve,reject) => target.lookup('example.org',{all:true},(err,addresses) => {
    if (err) return reject(err);
    assert.deepEqual(addresses,[{address:'8.8.8.8',family:4}]); resolve();
  }));
  await assert.rejects(new Promise((resolve,reject)=>target.lookup('unexpected.example',{},err=>err?reject(err):resolve())));
});
