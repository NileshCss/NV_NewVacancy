'use strict';

const US_2027_META = Object.freeze({
  title: 'Class of 2027 US Student Workspace · NewVacancy',
  description: 'Build a factual résumé, discover nearby and remote US Class of 2027 openings, and review cover notes before applying.',
  canonical: 'https://www.newvacancy.live/us-2027',
});

function renderUs2027Html(indexHtml) {
  const tags = [
    `<meta name="description" content="${US_2027_META.description}"/>`,
    `<meta property="og:type" content="website"/>`,
    `<meta property="og:title" content="${US_2027_META.title}"/>`,
    `<meta property="og:description" content="${US_2027_META.description}"/>`,
    `<meta property="og:url" content="${US_2027_META.canonical}"/>`,
    `<link rel="canonical" href="${US_2027_META.canonical}"/>`,
  ].join('\n  ');

  const withTitle = indexHtml.replace(
    /<title>[^<]*<\/title>/i,
    `<title>${US_2027_META.title}</title>`
  );
  if (/<\/head>/i.test(withTitle)) {
    return withTitle.replace(/<\/head>/i, `  ${tags}\n</head>`);
  }
  return `${tags}\n${withTitle}`;
}

module.exports = { US_2027_META, renderUs2027Html };
