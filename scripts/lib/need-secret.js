'use strict';
/* NOSE - what a script says when a variable it needs is not set.
 *
 * Several scripts need a credential that should not sit in the environment of
 * every terminal: the database admin address, the Netlify token, the app roles'
 * addresses. Each one, with its variable unset, stops BEFORE connecting
 * anywhere and says the same one sentence, so a person who has never typed
 * `read -rs` before is told exactly how to hand it over for this session only.
 *
 * The sentence is the same whether or not the value is also kept as a
 * Codespaces secret, so it stays true however the owner keeps them. Nothing
 * here reads or prints a value: it takes names, and the environment only to
 * ask which names are empty.
 *
 * Plain Node, no dependency: required by scripts/lib/rerun.js and by scripts
 * that never load it.
 */

/* ["A"] -> "read -rs A && export A"; ["A","B"] -> "read -rs A && export A && read -rs B && export B" */
function typeCommand(names) {
  return names.map(n => `read -rs ${n} && export ${n}`).join(' && ');
}

/* One sentence naming what is missing and how to give it for this session
   only. `names` is a list of variable names, none empty. */
function supplySentence(names) {
  const list = names.join(', ');
  const many = names.length > 1;
  return `${list} ${many ? 'are' : 'is'} not set: to give ${many ? 'them' : 'it'} to this one session without saving ` +
         `${many ? 'them' : 'it'}, type ${typeCommand(names)}, paste ${many ? 'each value' : 'the value'} and press Enter ` +
         `(nothing shows on the screen), run this command again, and close the terminal when you are done`;
}

/* The names in `needs` that are unset or empty in `env`, or []. */
function missingNames(needs, env = process.env) {
  return needs.filter(k => !env[k]);
}

/* null when every name is set, else the sentence. */
function missingSentence(needs, env = process.env) {
  const missing = missingNames(needs, env);
  return missing.length ? supplySentence(missing) : null;
}

module.exports = { typeCommand, supplySentence, missingNames, missingSentence };
