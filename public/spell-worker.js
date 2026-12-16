// Folio spell checker (runs in a background worker so typing never lags).
// Uses Typo.js with the Hunspell English dictionaries (en-GB / en-US).
importScripts('vendor/typo/typo.js');
let dict = null, lang = null;
const cache = new Map();

function known(w) {
  if (cache.has(w)) return cache.get(w);
  let ok = dict.check(w);
  if (!ok && /^[A-Z][a-z]/.test(w)) ok = dict.check(w.toLowerCase());           // capitalised at sentence start
  if (!ok && /['’]s$/i.test(w)) ok = known(w.slice(0, -2));                      // possessive: Smith's
  if (!ok && /-/.test(w)) ok = w.split('-').every((p) => !p || known(p));        // hyphenated: cross-country
  if (!ok && /^[A-Z0-9]+s?$/.test(w)) ok = true;                                  // acronyms: GDP, FTAs
  cache.set(w, ok);
  return ok;
}

onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      if (lang === m.lang && dict) return postMessage({ type: 'ready', lang });
      const base = `vendor/dict/${m.lang}/`;
      const [aff, dic] = await Promise.all([fetch(base + 'index.aff').then((r) => r.text()), fetch(base + 'index.dic').then((r) => r.text())]);
      dict = new Typo(m.lang.replace('-', '_'), aff, dic);
      lang = m.lang; cache.clear();
      postMessage({ type: 'ready', lang });
    } else if (m.type === 'check') {
      if (!dict) return postMessage({ type: 'checked', id: m.id, bad: [] });
      postMessage({ type: 'checked', id: m.id, bad: m.words.filter((w) => !known(w)) });
    } else if (m.type === 'suggest') {
      postMessage({ type: 'suggest', id: m.id, list: dict ? dict.suggest(m.word, 7) : [] });
    }
  } catch (err) { postMessage({ type: 'error', id: m.id, error: String(err) }); }
};
