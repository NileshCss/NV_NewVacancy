'use strict';
const dns = require('node:dns').promises;
const net = require('node:net');
const blocked = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0',8], ['10.0.0.0',8], ['100.64.0.0',10], ['127.0.0.0',8],
  ['169.254.0.0',16], ['172.16.0.0',12], ['192.0.0.0',24], ['192.0.2.0',24],
  ['192.88.99.0',24], ['192.168.0.0',16], ['198.18.0.0',15], ['198.51.100.0',24],
  ['203.0.113.0',24], ['224.0.0.0',4], ['240.0.0.0',4]
]) blocked.addSubnet(address,prefix,'ipv4');
function isPublicIPv4(address) {
  return net.isIPv4(address) && !blocked.check(address, 'ipv4');
}
function parsePublicHttpUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.port || url.hostname.endsWith('.') || url.hostname === 'localhost' ||
      !url.hostname.includes('.') || (net.isIP(url.hostname) && !isPublicIPv4(url.hostname))) {
    throw new Error('Unsupported or unsafe job URL');
  }
  // IPv6-only hosts and nonstandard ports are intentionally unsupported in this release.
  return url;
}
async function resolvePublicTarget(value, resolve = dns.lookup) {
  const url = parsePublicHttpUrl(value);
  const addresses = net.isIPv4(url.hostname) ? [{address:url.hostname,family:4}] :
    await resolve(url.hostname, {family:4, all:true});
  if (!addresses.length || addresses.some(record => !isPublicIPv4(record.address))) {
    throw new Error('Job URL does not resolve to an allowed public IPv4 address');
  }
  const address = addresses[0].address;
  const lookup = (hostname, options, callback) => {
    if (hostname !== url.hostname) return callback(new Error('Unexpected redirect or hostname'));
    if (options?.all) return callback(null, [{address, family:4}]);
    return callback(null, address, 4);
  };
  return { url, address, lookup };
}
module.exports = { isPublicIPv4, parsePublicHttpUrl, resolvePublicTarget };
