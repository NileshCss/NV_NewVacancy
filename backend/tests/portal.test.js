'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

test('home search preserves private jobs, multiple keywords and URL punctuation', async () => {
  const { portalSearch, matchesSearch } = await import('../../frontend/src/utils/portalSearch.js');
  const sample = { title: 'DevOps Engineer', category: 'private', organization: 'Example', location: 'Boston', tags: ['C++'] };
  const query = portalSearch(' DevOps C++ ');
  assert.equal(query.split('?')[0], 'job-search');
  const term = new URLSearchParams(query.split('?')[1]).get('q');
  assert.equal(term, 'DevOps C++');
  assert.equal(matchesSearch(sample, term), true);
  assert.equal(matchesSearch(sample, 'devops boston'), true);
  assert.equal(matchesSearch({ title: 'SSC officer' }, term), false);
});

test('portal tokens provide readable text in both themes', () => {
  const css = readFileSync(join(__dirname,'../../frontend/src/styles/portal.css'), 'utf8');
  function luminance(hex) {
    const rgb = hex.slice(1).match(/../g).map(c => parseInt(c,16)/255)
      .map(v => v <= 0.04045 ? v/12.92 : ((v + 0.055)/1.055) ** 2.4);
    return rgb[0]*0.2126 + rgb[1]*0.7152 + rgb[2]*0.0722;
  }
  const colors = {};
  for (const block of css.split('}').slice(0,2)) {
    for (const [,name,code,alias] of block.matchAll(/--([\w-]+): (?:#([a-f0-9]+)|var\(--([\w-]+)\));/g)) {
      colors[name] = alias ? colors[alias] : '#' + (code.length === 3 ? code.replace(/./g,'$&$&') : code);
    }
    for (const [fg,bg] of [['text-primary','bg-base'],['text-muted','bg-input'],['text-secondary','soft'],
      ['text-secondary','warm'],['brand','bg-base'],['action-text','action'],['forest','peach'],['forest','mint']]) {
      const values=[luminance(colors[fg]),luminance(colors[bg])];
      assert.ok((Math.max(...values)+0.05)/(Math.min(...values)+0.05) >= 4.5, fg+' on '+bg);
    }
  }
});
