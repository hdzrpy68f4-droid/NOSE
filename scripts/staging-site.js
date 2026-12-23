#!/usr/bin/env node
'use strict';
/* NOSE - what makes a Netlify build a staging build, and what it may not hold.
 *
 *   node scripts/staging-site.js check   build.sh's first step
 *   node scripts/staging-site.js mark    build.sh's last step, on dist/
 *
 * The staging site is a second Netlify project on this repository whose
 * production branch is "staging" (PARSER-HANDOFF.md section 13, "The staging
 * site"). A second project, not a branch deploy of the live one: a project's
 * branch deploys and previews share its Blobs - votes, sessions, palates, PDFs.
 *
 * Which build is which comes from Netlify's own read-only build variables:
 *   not on Netlify, or BRANCH unset, or BRANCH=live   nothing here applies
 *   any other branch                                  a test build
 * A test build is refused unless it is the branch staging in the production
 * context, and refused if a database or Supabase address it can see is a live
 * project's, or cannot be read. Values are never printed, names only. A
 * variable with only the Functions scope is not visible to a build, so it is
 * reported as not visible, not as absent.
 *
 * mark adds two headers to dist/_headers: X-Robots-Tag, so search engines
 * leave the copy alone, and X-Nose-Staging with the commit, which
 * scripts/live-check.sh --staging waits for.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PRODUCTION_REF_SHA256 } = require('./supabase-check.js');

const HEADERS = path.resolve(__dirname, '../dist/_headers');
const ADDRESSES = ['SUPABASE_URL', 'NOSE_DB_URL', 'NOSE_B2B_DB_URL', 'NOSE_DB_ADMIN_URL'];

const isTestBuild = env => env.NETLIFY === 'true' && !!env.BRANCH && env.BRANCH !== 'live';

/* The project an address belongs to: <ref>.supabase.co, db.<ref>.supabase.co,
   or <role>.<ref> as the user of a pooler address. Null when none is there. */
function refOf(value) {
  let u;
  try { u = new URL(String(value).trim()); } catch { return null; }
  const host = /^(?:db\.)?([a-z0-9]+)\.supabase\.co$/.exec(u.hostname.toLowerCase());
  if (host) return host[1];
  if (!u.hostname.toLowerCase().endsWith('.pooler.supabase.com')) return null;
  let user;
  try { user = decodeURIComponent(u.username); } catch { return null; }
  const m = /^[a-z0-9_]+\.([a-z0-9]+)$/i.exec(user);
  return m ? m[1].toLowerCase() : null;
}

/* { test, problems, lines } - problems empty means the build may go on. */
function check(env, production = PRODUCTION_REF_SHA256) {
  if (!isTestBuild(env)) return { test: false, problems: [], lines: [] };
  const problems = [], lines = [];
  if (env.BRANCH !== 'staging' || env.CONTEXT !== 'production') {
    problems.push('only the branch staging, as the production branch of the staging project, is built for testing - a preview or branch deploy shares its project\'s stored data');
  }
  for (const name of ADDRESSES) {
    if (!env[name]) { lines.push(`${name}: not visible to this build`); continue; }
    const ref = refOf(env[name]);
    if (!ref) problems.push(`${name} is set but names no Supabase project this check can read`);
    else if (production.includes(crypto.createHash('sha256').update(ref).digest('hex'))) problems.push(`${name} is a LIVE project's address - staging needs its own`);
    else lines.push(`${name}: not a live project`);
  }
  return { test: true, problems, lines };
}

/* The committed _headers, with the two staging lines under its first block. */
function marked(text, commit) {
  if (!/^[0-9a-f]{40}$/.test(String(commit))) throw new Error('COMMIT_REF is not a full commit id');
  if (!/^\/\*\n/m.test(text)) throw new Error('_headers has no /* block');
  return text.replace(/^\/\*\n/m, () => `/*\n  X-Robots-Tag: noindex, nofollow\n  X-Nose-Staging: ${commit}\n`);
}

function main(mode, env = process.env) {
  if (mode !== 'check' && mode !== 'mark') { console.error('usage: node scripts/staging-site.js check|mark'); return 2; }
  if (!isTestBuild(env)) return 0;
  if (mode === 'mark') {
    try { fs.writeFileSync(HEADERS, marked(fs.readFileSync(HEADERS, 'utf8'), env.COMMIT_REF)); }
    catch { console.log('FAIL: staging: could not mark dist/_headers - it needs a /* block, and COMMIT_REF a full commit id'); return 1; }
    console.log('==> staging: dist/_headers marked with the commit, and noindex');
    return 0;
  }
  const { problems, lines } = check(env);
  console.log('==> staging build');
  for (const l of lines) console.log(`    ${l}`);
  for (const p of problems) console.log(`FAIL: staging: ${p}`);
  return problems.length ? 1 : 0;
}

module.exports = { isTestBuild, refOf, check, marked };
if (require.main === module) process.exit(main(process.argv[2]));
