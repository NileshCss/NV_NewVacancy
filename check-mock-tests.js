// Check if migration 028 was applied by querying policies
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, 'backend', '.env') });

const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim();
const SUPABASE_ANON_KEY = (process.env.SUPABASE_ANON_KEY || '').trim();

async function check() {
  console.log('\n=== CHECKING MOCK_TESTS RLS POLICIES ===\n');

  // Use Supabase REST with anon key to call an RPC or raw SQL
  // Try querying pg_policies via a read (won't work without rpc)
  // Instead, let's test: can we INSERT a row with anon key? That tells us about RLS
  
  // First, let's check if mock_tests has ANY data
  const listRes = await fetch(`${SUPABASE_URL}/rest/v1/mock_tests?select=id,name,status,created_at&order=created_at.desc&limit=5`, {
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
    }
  });
  console.log('1. List mock_tests (anon):', listRes.status);
  const data = await listRes.json();
  console.log('   Data:', JSON.stringify(data));
  
  // Check mock_test_questions
  const mqRes = await fetch(`${SUPABASE_URL}/rest/v1/mock_test_questions?select=id,mock_test_id&limit=5`, {
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
    }
  });
  console.log('\n2. List mock_test_questions (anon):', mqRes.status);
  const mqData = await mqRes.json();
  console.log('   Data:', JSON.stringify(mqData));
  
  // Check count using Prefer: count=exact
  const countRes = await fetch(`${SUPABASE_URL}/rest/v1/mock_tests?select=id`, {
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
      'Prefer': 'count=exact',
      'Range-Unit': 'items',
      'Range': '0-0'
    }
  });
  const rangeHeader = countRes.headers.get('content-range');
  console.log('\n3. Content-Range header:', rangeHeader);
  // Format: "0-0/N" where N is total count
  if (rangeHeader) {
    const total = rangeHeader.split('/')[1];
    console.log('   Total rows (via range):', total);
  }

  // Check if exams work (for comparison since exams do work)
  const examsRes = await fetch(`${SUPABASE_URL}/rest/v1/exams?select=id,name&limit=3`, {
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
    }
  });
  console.log('\n4. List exams (anon, for comparison):', examsRes.status);
  const examsData = await examsRes.json();
  console.log('   Exams:', JSON.stringify(examsData).substring(0, 300));

  console.log('\n=== CONCLUSION ===');
  if (Array.isArray(data) && data.length === 0) {
    console.log('The mock_tests table returned 0 rows.');
    console.log('This means either:');
    console.log('  A) The table is EMPTY (no mock tests were ever saved to the DB)');
    console.log('  B) RLS policies block anon reads (migration 028 requires auth.uid() IS NOT NULL)');
    console.log('');
    console.log('Since anon key has no auth.uid(), option B is EXPECTED.');
    console.log('The frontend Supabase fallback uses the AUTHENTICATED user session,');
    console.log('so it should work IF mock tests actually exist in the DB.');
    console.log('');
    console.log('Range header says total rows:', rangeHeader ? rangeHeader.split('/')[1] : 'unknown');
  }
  
  console.log('\n=== DONE ===\n');
}

check().catch(e => console.error('Script error:', e));
