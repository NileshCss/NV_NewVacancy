// Quick diagnostic script to check mock_tests table
require('dotenv').config({ path: __dirname + '/.env' });
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

async function check() {
  console.log('\n=== MOCK TESTS DIAGNOSTIC ===\n');
  
  // 1. Check if mock_tests table exists and has data
  console.log('1. Checking mock_tests table with service-role key...');
  const { data: tests, error: testsErr } = await supabase
    .from('mock_tests')
    .select('id, name, status, created_at')
    .order('created_at', { ascending: false })
    .limit(10);
  
  if (testsErr) {
    console.log('   ERROR:', testsErr.message, testsErr.code);
  } else {
    console.log(`   Found ${tests?.length || 0} mock test(s):`);
    (tests || []).forEach(t => console.log(`   - [${t.status}] "${t.name}" (id: ${t.id}, created: ${t.created_at})`));
  }

  // 2. Check with anon key (simulating frontend RLS)
  console.log('\n2. Checking mock_tests with ANON key (RLS active)...');
  const anonClient = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_ANON_KEY
  );
  const { data: anonTests, error: anonErr } = await anonClient
    .from('mock_tests')
    .select('id, name, status')
    .limit(10);
  
  if (anonErr) {
    console.log('   ERROR:', anonErr.message, anonErr.code);
  } else {
    console.log(`   Found ${anonTests?.length || 0} mock test(s) via anon key`);
  }

  // 3. Check mock_test_questions table
  console.log('\n3. Checking mock_test_questions table...');
  const { data: mtq, error: mtqErr } = await supabase
    .from('mock_test_questions')
    .select('id, mock_test_id, question_id')
    .limit(5);
  
  if (mtqErr) {
    console.log('   ERROR:', mtqErr.message, mtqErr.code);
    if (mtqErr.code === '42P01') console.log('   ⚠ TABLE DOES NOT EXIST!');
  } else {
    console.log(`   Found ${mtq?.length || 0} mock_test_questions row(s)`);
  }

  // 4. Check RLS policies
  console.log('\n4. Checking RLS status on mock_tests...');
  const { data: rls, error: rlsErr } = await supabase.rpc('exec_sql', {
    sql: "SELECT relname, relrowsecurity FROM pg_class WHERE relname = 'mock_tests'"
  }).maybeSingle();
  
  if (rlsErr) {
    console.log('   Could not check RLS via RPC (expected if exec_sql not available)');
  } else {
    console.log('   RLS result:', rls);
  }

  console.log('\n=== DONE ===\n');
}

check().catch(e => console.error('Script error:', e));
