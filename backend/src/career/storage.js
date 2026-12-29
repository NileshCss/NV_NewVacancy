'use strict';
async function read(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
const own = (db, table, id, fields = '*') => read(db.from(table).select(fields).eq('user_id',id).maybeSingle());
async function notice(db, id, key, message, jobId = null) {
  const rows = await read(db.from('career_events').upsert({
    user_id: id, event_key: key, message, job_id: jobId
  }, { onConflict: 'user_id,event_key', ignoreDuplicates: true }).select('id'));
  return rows.length > 0;
}
module.exports = { read, own, notice };
