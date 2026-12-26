const { createClient } = require('@supabase/supabase-js')

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_KEY in the environment before running this script.');
}
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false } })

async function checkJobs() {
  const { data, error, count } = await supabase.from('jobs').select('*', { count: 'exact' })
  if (error) {
    console.error('Error fetching jobs:', error)
  } else {
    console.log(`Total jobs in database: ${count}`)
    console.log(data)
  }
}

checkJobs()
