'use strict';

// Administrator utility. Dry run by default. Does not contact a database until explicitly requested.
const { readFileSync } = require('node:fs');
const { read } = require('./storage');

function parseZips(text) {
  const [header,...lines] = text.trim().replace(/^\uFEFF/,'').split(/\r?\n/);
  if (header !== 'zip,lat,lng' || !lines.length) throw new Error('Expected zip,lat,lng and at least one row');
  const seen = new Set();
  return lines.map((line,index)=>{
    const [zip,lat,lng,...extra]=line.split(',').map(s=>s.trim());
    if (!/^(?!00000)\d{5}$/.test(zip) || extra.length || seen.has(zip) ||
        ![lat,lng].every(x=>/^-?\d+(\.\d+)?$/.test(x)) || Math.abs(+lat)>90 || Math.abs(+lng)>180) {
      throw new Error('Invalid or duplicate ZIP record on row '+(index+2));
    }
    seen.add(zip);
    return {zip,lat:+lat,lng:+lng};
  });
}

async function run() {
  const rows=parseZips(readFileSync(process.argv[2],'utf8'));
  console.log(rows.length+' validated ZIP centroids');
  if (process.argv[3]!=='--import-staging') return;
  require('dotenv').config({path:require('node:path').join(__dirname,'../../.env')});
  if (process.env.SUPABASE_URL!==process.env.CAREER_STAGING_URL || !process.env.CAREER_STAGING_URL) {
    throw new Error('Expected an explicitly identified staging database');
  }
  const db=require('../config/supabase');
  for (let i=0;i<rows.length;i+=500) {
    await read(db.from('career_zips').upsert(rows.slice(i,i+500),{onConflict:'zip'}));
  }
  console.log('Staging import complete');
}
if (require.main===module) run().catch(e=>{console.error(e.code || e.message);process.exitCode=1;});
module.exports={parseZips};
