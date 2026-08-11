// Final diagnostic - check what actually happens vs what anon key sees
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, 'backend', '.env') });

const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim();
const SUPABASE_ANON_KEY = (process.env.SUPABASE_ANON_KEY || '').trim();
const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_KEY || '').trim();

async function check() {
  console.log('\n=== SERVICE KEY VALIDATION ===\n');

  // Validate service key
  const res1 = await fetch(`${SUPABASE_URL}/rest/v1/mock_tests?select=id,name,status&limit=5`, {
    headers: {
      'apikey': SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
    }
  });
  console.log('Service key → status:', res1.status, '| ok:', res1.ok);
  if (!res1.ok) {
    const t = await res1.text();
    console.log('Service key error:', t);
  } else {
    console.log('Service key data:', await res1.text());
  }

  // Validate anon key
  const res2 = await fetch(`${SUPABASE_URL}/rest/v1/mock_tests?select=id,name,status&limit=5`, {
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
    }
  });
  console.log('\nAnon key → status:', res2.status, '| ok:', res2.ok);
  const data = await res2.text();
  console.log('Anon key data:', data);
  
  // Decode the service key JWT to check role claim
  const parts = SUPABASE_SERVICE_KEY.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString());
      console.log('\nService key JWT payload:', JSON.stringify(payload, null, 2));
    } catch (e) {
      console.log('Could not decode JWT:', e.message);
    }
  }

  console.log('\n=== DONE ===');
}

check().catch(e => console.error('Script error:', e));
