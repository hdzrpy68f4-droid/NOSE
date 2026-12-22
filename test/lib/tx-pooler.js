'use strict';
/* NOSE - a transaction-mode pooler in front of ONE PGlite backend, for tests.
 * Database security audit, 2026-12-14.
 *
 * What it is. A TCP listener that speaks PostgreSQL's wire protocol to a real
 * driver (pg) and lends the one PGlite session to one client at a time, for
 * one transaction (or one statement outside a transaction), as a transaction
 * pooler such as Supavisor (port 6543) does: the backend is taken at a
 * client's first message and handed back at the ReadyForQuery that says
 * "idle". Each listener is bound to a database role, so one test can reach the
 * same data as the table owner (the admin address) and as nose_b2b (the pooler
 * address): the backend runs SET SESSION AUTHORIZATION before a lend.
 *
 * What it is NOT. It is not Supavisor. There is exactly one backend, so
 * "a different backend for the next transaction" is not exercised, and a
 * session-level setting made by one client stays on the one session for the
 * next - which is what a pooler that does not reset its connections would do,
 * and is why a session-level set_config is caught here. What happens to an
 * open transaction when a client vanishes is a MODE chosen by the test
 * (onAbandon), because that is exactly what is not known about the real one:
 *   'rollback'  the pooler rolls the backend back at once (PgBouncer-like)
 *   'hold'      the backend stays lent until holdMs, then is rolled back (the
 *               server's idle-in-transaction timeout, emulated)
 *   'keep'      the backend is handed to the next client still inside the
 *               transaction (a broken pooler)
 * Nothing here is used by the application; it exists only under test/. */

const net = require('net');

const SSL_REQUEST = 80877103;
const CANCEL_REQUEST = 80877102;
const sleep = ms => new Promise(r => setTimeout(r, ms));

class TxPooler {
  /* db: a PGlite. onAbandon: 'rollback' | 'hold' | 'keep'. holdMs: for 'hold'. */
  constructor(db, { onAbandon = 'rollback', holdMs = 1500 } = {}) {
    this.db = db;
    this.onAbandon = onAbandon;
    this.holdMs = holdMs;
    this.servers = [];
    this.sockets = new Set();
    this.busy = false;
    this.waiters = [];
    this.sessionRole = null;
    this.stats = { lends: 0, abandoned: 0, connections: 0, maxQueued: 0 };
    this.events = [];
  }

  async acquire() {
    while (this.busy) {
      this.stats.maxQueued = Math.max(this.stats.maxQueued, this.waiters.length + 1);
      await new Promise(r => this.waiters.push(r));
    }
    this.busy = true;
    this.stats.lends++;
  }
  release() { this.busy = false; const n = this.waiters.shift(); if (n) n(); }

  /* A listener whose clients run as `role`. Resolves the port. */
  listen(role) {
    return new Promise((resolve, reject) => {
      const server = net.createServer(sock => this.handle(sock, role));
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => { this.servers.push(server); resolve(server.address().port); });
    });
  }

  async close() {
    for (const s of this.sockets) s.destroy();
    await Promise.all(this.servers.map(s => new Promise(r => s.close(() => r()))));
    this.servers = [];
  }

  handle(sock, role) {
    this.stats.connections++;
    this.sockets.add(sock);
    sock.setNoDelay(true);
    let buf = Buffer.alloc(0);
    let holding = false;
    let chain = Promise.resolve();
    let closed = false;

    const forward = async frame => {
      if (!holding) {
        await this.acquire();
        holding = true;
        if (this.sessionRole !== role) { await this.db.exec(`set session authorization ${role}`); this.sessionRole = role; }
      }
      const chunks = [];
      await this.db.execProtocolRawStream(new Uint8Array(frame), { onRawData: d => chunks.push(Buffer.from(d)) });
      const out = Buffer.concat(chunks);
      if (out.length && !closed && sock.writable) sock.write(out);
      /* the last ReadyForQuery in the answer says whether the backend is idle again */
      let status = null;
      for (let i = 0; i + 5 <= out.length;) {
        const len = out.readInt32BE(i + 1);
        if (out[i] === 0x5a && len === 5) status = String.fromCharCode(out[i + 5]);
        i += 1 + len;
        if (len < 4) break;
      }
      if (status === 'I' && holding) { holding = false; this.release(); }
    };

    const pump = () => {
      for (;;) {
        if (buf.length < 4) return;
        const len0 = buf.readInt32BE(0);
        let frame;
        if (buf.length >= 8 && (buf.readInt32BE(4) === SSL_REQUEST || buf.readInt32BE(4) === CANCEL_REQUEST) && len0 <= 16) {
          if (buf.length < len0) return;
          const code = buf.readInt32BE(4);
          buf = buf.subarray(len0);
          if (code === SSL_REQUEST) sock.write('N');
          else sock.end();   /* a cancel request: nothing to cancel */
          continue;
        }
        if (buf.length >= 8 && buf.readInt32BE(4) === 196608) {                   /* startup message: no type byte */
          if (buf.length < len0) return;
          frame = buf.subarray(0, len0); buf = buf.subarray(len0);
        } else {
          if (buf.length < 5) return;
          const total = 1 + buf.readInt32BE(1);
          if (buf.length < total) return;
          frame = buf.subarray(0, total); buf = buf.subarray(total);
          if (frame[0] === 0x58) { sock.end(); return; }                          /* Terminate */
        }
        const f = Buffer.from(frame);
        chain = chain.then(() => (closed ? null : forward(f))).catch(() => { sock.destroy(); });
      }
    };

    sock.on('data', d => { buf = Buffer.concat([buf, d]); pump(); });
    sock.on('error', () => {});
    sock.on('close', () => {
      closed = true;
      this.sockets.delete(sock);
      chain = chain.then(async () => {
        if (!holding) return;
        this.stats.abandoned++;
        this.events.push({ at: Date.now(), event: 'abandoned', mode: this.onAbandon });
        const settle = async () => { await this.db.exec('rollback').catch(() => {}); };
        if (this.onAbandon === 'rollback') await settle();
        else if (this.onAbandon === 'hold') { await sleep(this.holdMs); await settle(); }
        /* 'keep': hand the backend over as it is, mid-transaction */
        holding = false;
        this.release();
      }).catch(() => {});
    });
  }
}

module.exports = { TxPooler };
