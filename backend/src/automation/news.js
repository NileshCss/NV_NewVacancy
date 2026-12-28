'use strict';
const { check } = require('./gateway');

// Generate only from complete sentences. The model chooses the central fact and a reader
// takeaway, but cannot supply a new name, number, deadline, or change a negation.
const guidance = {
  application: 'Check eligibility and the application steps in the official notice.',
  exam: 'Use the official notice to confirm the exam schedule and required documents.',
  ai: 'Check the source for access requirements and usage limits before trying the tool.',
  work: 'Read the source for details that may affect your job search.'
};
function simplify(text) {
  const brief = text.replace(/\bhas announced that\b/gi,'says')
    .replace(/\bin order to\b/gi,'to')
    .replace(/\bat this point in time\b/gi,'now')
    .replace(/\bis currently accepting applications\b/gi,'is taking applications')
    .replace(/\bwill be required to\b/gi,'must')
    .replace(/\bhas made available\b/gi,'has released')
    .replace(/\bfor the purpose of\b/gi,'for');
  if (brief !== text) return brief;
  // Recast common announcements while preserving both sides of the verb verbatim.
  const announcement = text.match(/^([^,;:!?]{2,80}?) (?:has |have )?(launched|released|published|introduced|announced|unveiled) (.{5,})[.]$/i);
  if (announcement) {
    const [,who,verb,what] = announcement;
    const noun = {launched:'Launch',released:'Release',published:'Publication',
      introduced:'Introduction',announced:'Announcement',unveiled:'Unveiling'}[verb.toLowerCase()];
    return noun + ' from ' + who + ' — ' + what + '.';
  }
  // Mark unchanged source language explicitly.
  return 'The source reports “' + text + '”';
}
async function summarize(title, description, ai) {
  const sentences = description.split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .filter(s => s.length >= 25 && s.length <= 260 && !/ignore .*instructions|system prompt|https?:|output only/i.test(s))
    .slice(0, 12);
  check(sentences.length, 'NO_NEWS_EVIDENCE');
  return ai('Choose one complete factual sentence that best summarizes the headline for job seekers. Select a takeaway topic from application, exam, ai, work. Return JSON with only index (zero-based integer) and topic. Do not supply text.',
    { title, sentences }, output => {
      check(Object.keys(output).length === 2 && Number.isInteger(output.index) && sentences[output.index] &&
        typeof output.topic === 'string' && Object.hasOwn(guidance,output.topic));
      const fact = simplify(sentences[output.index]);
      return fact + (/[.!?”]$/.test(fact) ? ' ' : '. ') + guidance[output.topic];
    }, undefined, {
      type:'object', additionalProperties:false, required:['index','topic'],
      properties:{ index:{type:'integer',minimum:0,maximum:sentences.length-1},
        topic:{type:'string',enum:Object.keys(guidance)} }
    });
}
module.exports = { summarize };
