'use strict';
const { check } = require('./gateway');
const fields = new Set(('title organization category location department state qualification experience vacancies ' +
  'salary_range age_limit apply_url notification_url last_date job_description is_featured is_active tags ' +
  'posted_at created_by status employment_type work_mode updated_at').split(' '));

function validateJob(req,res,next) {
  try {
    const data = req.body;
    check(data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length);
    for (const [key,value] of Object.entries(data)) {
      check(fields.has(key));
      if (['is_featured','is_active'].includes(key)) check(typeof value === 'boolean');
      else if (key === 'vacancies') check(value === null || (Number.isSafeInteger(value) && value >= 0));
      else if (key === 'tags') check(Array.isArray(value) && value.length <= 80 &&
        value.every(tag => typeof tag === 'string' && tag.length <= 80 && !/[<>]/.test(tag)));
      else if (value !== null) check(typeof value === 'string' && !/[<>\0]/.test(value)
        && value.length <= (key === 'job_description' ? 20000 : 2000));
    }
    for (const name of ['title','organization']) {
      if (req.method === 'POST' || name in data) check(data[name]?.trim() && data[name].length <= 200);
    }
    if (req.method === 'POST' || 'category' in data) check(['govt','private'].includes(data.category));
    if (req.method === 'POST' || 'apply_url' in data) check(data.apply_url);
    for (const link of [data.apply_url,data.notification_url].filter(Boolean)) {
      const url = new URL(link);
      check(['https:','http:'].includes(url.protocol) && !url.username && !url.password);
    }
    if (data.last_date) check(/^\d{4}-\d\d-\d\d$/.test(data.last_date) &&
      new Date(data.last_date).toISOString().startsWith(data.last_date));
    if ('status' in data) check(['published','expired','draft'].includes(data.status));
    if (req.method === 'POST') {
      data.created_by = req.user.id;
      data.posted_at = new Date().toISOString();
    } else {
      delete data.created_by;
      delete data.posted_at;
      data.updated_at = new Date().toISOString();
    }
    next();
  } catch {
    res.status(400).json({error:'Check the job fields, dates and application URL.'});
  }
}
module.exports = { validateJob };
