'use strict';
const { query, settings, check, dayIST } = require('./gateway');
const { readAllowed, publicURL } = require('./network');
const { loadSources } = require('./feeds');

function expired(reason, stamp) {
  return { status:'expired', is_active:false, deactivated_reason:reason, updated_at:stamp };
}
async function checkLink(value, hosts, read = readAllowed) {
  const url = publicURL(value);
  check(hosts.includes(url.hostname), 'UNAPPROVED_LINK_HOST');
  const { status } = await read(url.href, true);
  if (status === 404 || status === 410) return 'http_' + status;
  check(status >= 200 && status < 400, 'LINK_CHECK_DEFERRED');
  return null;
}
async function expire({ db, report, read, now = Date.now(), hosts }) {
  const stamp = new Date(now).toISOString();
  const cutoff = new Date(now - 86400000).toISOString();
  const active = q => q.eq('status','published').eq('is_active',true);
  const dates = await query(db.from('jobs').update(expired('deadline',stamp))
    .in('status',['published','draft','flagged_review'])
    .or('last_date.lt.' + dayIST(now) + ',apply_deadline.lt.' + stamp).select('id'));
  const stats = { updated: dates.length, date_expired:dates.length, url_expired:0, links_checked:0, errors:0 };
  const offers = await query(db.from('affiliates').update({ is_active:false, updated_at:stamp })
    .eq('is_active',true).lte('expires_at',stamp).select('id'));
  stats.offers_expired = offers.length;
  if (!hosts) hosts = [...new Set((await loadSources(db)).flatMap(s => s.hosts))];
  if (!hosts.length) return stats;
  const jobs = await query(active(db.from('jobs').select('id,apply_url,updated_at'))
    .or(hosts.map(h => 'apply_url.ilike.https://' + h + '/*').join(','))
    .or('last_link_checked_at.is.null,last_link_checked_at.lt.' + cutoff)
    .order('last_link_checked_at',{nullsFirst:true}).order('id').limit(30));
  for (const job of jobs) {
    check(!(await settings(db)).paused, 'AUTOMATION_PAUSED', 503);
    const patch = { last_link_checked_at:stamp };
    try {
      const reason = await checkLink(job.apply_url,hosts,read);
      if (reason) Object.assign(patch,expired(reason,stamp));
    } catch (err) {
      stats.errors++;
      await report(err, job.id);
    }
    // A changed URL or edited listing invalidates the probe.
    if (patch.status) check(!(await settings(db)).paused, 'AUTOMATION_PAUSED', 503);
    const update = active(db.from('jobs').update(patch)).eq('id',job.id).eq('apply_url',job.apply_url);
    if (job.updated_at) update.eq('updated_at',job.updated_at);
    const changed = await query(update.select('id'));
    stats.links_checked++;
    if (patch.status && changed.length) { stats.updated++; stats.url_expired++; }
  }
  return stats;
}
module.exports = { expire, checkLink };
