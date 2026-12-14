#!/usr/bin/env node
'use strict';
/* NOSE - a copy of the votes, in a file. Codespace, by hand. PARSER-HANDOFF
 * s14, "Vote export".
 *
 *   node scripts/export-votes.js
 *
 * Reads every key of the two vote stores in Netlify Blobs - "match-feedback"
 * (the app's) and "b2b-votes" (the dispensaries') - and writes one JSON line
 * per vote, {"store","key","value"}, to b2b-out/votes/votes.jsonl, mode 600,
 * gitignored. Only the latest export is kept: it is written beside the file
 * and renamed over it, so a run that fails leaves the one before as it was.
 *
 * Read-only on Blobs: list and get, nothing else. It uploads nowhere. It
 * prints counts, never a key (a dispensary vote's key names its store).
 *
 * THE COPY HOLDS WHAT THE PRIVACY PAGE SAYS IS DELETED: after
 * scripts/b2b-store.js delete-store, run this again (or delete the file), or
 * that store's votes are still in it.
 *
 * Needs NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN, in the environment of this session only. */

const fs = require('fs');
const path = require('path');
const need = require('./lib/need-secret');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'b2b-out', 'votes', 'votes.jsonl');
const STORES = Object.freeze(['match-feedback', 'b2b-votes']);   // netlify/lib/beacon.js, lib/b2b-votes.js; the test checks both
const AT_ONCE = 10;
const USAGE = 'usage: node scripts/export-votes.js';

class Refusal extends Error {}

async function main(argv = process.argv.slice(2), { env = process.env, log = console.log, error = console.error, out = OUT, getStore } = {}) {
  if (argv.length) { error(USAGE); return 2; }
  if (!env.NETLIFY_SITE_ID || !env.NETLIFY_AUTH_TOKEN) {
    error(`REFUSED: ${need.missingSentence(['NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN'], env)}`);
    return 1;
  }
  const dir = path.dirname(out);
  const tmp = path.join(dir, `${path.basename(out)}.tmp`);
  let fd = null;
  try {
    const open = getStore || require('@netlify/blobs').getStore;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.rmSync(tmp, { force: true });
    fd = fs.openSync(tmp, 'wx', 0o600);
    const counts = [];
    let total = 0;
    let gone = 0;
    for (const name of STORES) {
      const store = open({ name, siteID: env.NETLIFY_SITE_ID, token: env.NETLIFY_AUTH_TOKEN, consistency: 'strong' });
      let n = 0;
      /* paginate: one page at a time, to the last. */
      for await (const page of store.list({ paginate: true })) {
        const keys = page.blobs.map(b => b.key);
        for (let i = 0; i < keys.length; i += AT_ONCE) {
          const some = keys.slice(i, i + AT_ONCE);
          const values = await Promise.all(some.map(k => store.get(k, { type: 'text' })));
          for (let j = 0; j < some.length; j++) {
            if (values[j] === null) { gone++; continue; }   // deleted between the list and the read
            let value = values[j];
            try { value = JSON.parse(value); } catch { /* kept as the text it is */ }
            fs.writeSync(fd, `${JSON.stringify({ store: name, key: some[j], value })}\n`);
            n++;
          }
        }
      }
      counts.push(`${name}: ${n}`);
      total += n;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    /* A wrong site ID lists as empty. Never let that replace a copy with votes in it. */
    if (!total && fs.existsSync(out) && fs.statSync(out).size) {
      throw new Refusal('both stores list as empty and the earlier export is not - check NETLIFY_SITE_ID; the earlier export is kept');
    }
    fs.renameSync(tmp, out);
    log(`export-votes: ${counts.join(', ')}${gone ? `, ${gone} gone before they were read` : ''}`);
    log(`written to ${path.relative(ROOT, out).split(path.sep).join('/')}`);
    return 0;
  } catch (e) {
    /* Never the message of a Blobs error: it can name a key. */
    error(e instanceof Refusal ? `REFUSED: ${e.message}`
      : `export-votes stopped (${(e && e.name) || 'error'}) - nothing was replaced`);
    return 1;
  } finally {
    if (fd !== null) fs.closeSync(fd);
    fs.rmSync(tmp, { force: true });
  }
}

module.exports = { main, STORES, USAGE };

if (require.main === module) {
  main().then(code => { process.exitCode = code; });
}
