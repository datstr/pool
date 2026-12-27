// A share weighs the assignment its coinbase names: chosen before the work, it cannot be swapped for a better
// one once the hash is known, and it stays good however long the work was in flight. Real hashes, easy targets.
//   node test/bound.mjs
import { createHash } from 'node:crypto';
import { loadEngine } from '../lib/engine.mjs'; import { makeSigner } from '../lib/nostr.mjs'; import { Pool, KIND } from '../pool.mjs';
let bad = 0; const is = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`}`); };
const e = await loadEngine('btc:regtest'), s = makeSigner(e), { k, hash } = e, PREV = 'ab'.repeat(32), ZERO = '00'.repeat(32), sha = (b) => createHash('sha256').update(b).digest(), now = Math.floor(Date.now() / 1000);
const chain = { height: 100, hash: PREV, headers: { 100: { bits: 0x1d00ffff } }, onTip() {}, hashAt: () => PREV, judge: () => ({ ok: false }), hasBlock: () => false, sync() {} };
const pool = new Pool({ engine: e, chain, key: s.randomKey(), store: { read: () => null, append() {}, write() {} }, params: { minDifficulty: 0.000001, startDifficulty: 0.000004 } });
const c = { identities: new Set(), send() {} }; pool.clients.add(c); await pool.issueSplit(101); const split = pool.splits.get(101).event.id;
const key = s.randomKey(), me = s.pubkeyOf(key), other = s.randomKey(), spk = '0014' + '11'.repeat(20);
for (const x of [key, other]) pool.register(c, { descriptor: s.sign(x, { kind: KIND.miner, tags: [], content: { payout: { [pool.chainId]: spk } } }) });
const low = pool.currentAssignment(me), high = pool.issueAssignment(me, 0.000032, 'test'), next = pool.issueAssignment(me, 0.000008, 'test'), theirs = pool.currentAssignment(s.pubkeyOf(other));
next.from = 102; low.at = now - 90000; // one for the next height; one replaced a day ago

// mine on a coinbase whose commitment covers `bytes`, until the hash is under `target`
let salt = 0;
const mine = (bytes, target, height = '65', { sequence = 0xffffffff, lockTime = 0 } = {}) => {
  const commitment = hash.bytesToHex(hash.taggedHash('datstr/share', hash.hexToBytes(bytes)));
  const coinbase = { version: 2, inputs: [{ prevout: { txid: ZERO, vout: 0xffffffff }, scriptSig: `01${height}04` + (++salt).toString(16).padStart(8, '0'), sequence }], outputs: [{ value: 5e9, scriptPubKey: spk }, { value: 0, scriptPubKey: '6a20' + commitment }], lockTime };
  const h = Buffer.from(k.codec.encodeHex('BlockHeader', { version: 0x20000000, prevBlockHash: PREV, merkleRoot: k.codec.txid(coinbase), time: now, bits: 0x1d00ffff, nonce: 0 }), 'hex');
  for (let n = 0; ; n++) { h.writeUInt32LE(n, 76); if (sha(sha(h)).reverse().toString('hex') <= target) return { header: h.toString('hex'), coinbase: k.codec.encodeHex('Transaction', coinbase) }; }
};
const send = async (work, a, extra = {}, at = now) => { let ack; await pool.share({ send: (m) => (ack = m) }, s.sign(key, { kind: KIND.share, tags: [], created_at: at, content: { chain: pool.chainId, height: 101, ...work, branches: [], target: a.target, assignment: a.id, split, parents: [], ...extra } })); const r = s.content(ack.event); return [r.result, r.weight ?? 0]; };
const on = (a) => me + ZERO + a.id;

is('work done under an assignment is credited at it', await send(mine(on(high), high.target), high), ['ok', 0.000032]);
is('also when that was replaced long ago: work in flight is not lost', await send(mine(on(low), low.target), low), ['ok', 0.000004]);
const lucky = mine(on(low), high.target); // a hash good enough for the harder one
is('a lucky hash cannot be moved to a harder assignment', (await send(lucky, high))[0], 'commitment');
is('nor by writing another time on it', (await send(lucky, high, {}, now - 90000))[0], 'commitment');
is('it is credited at the one it was mined under', await send(lucky, low), ['ok', 0.000004]);
is('work that names no assignment is refused', (await send(mine(me + ZERO, low.target), low))[0], 'commitment');
is('a target other than the assignment\'s is refused', (await send(mine(on(low), high.target), low, { target: high.target }))[0], 'assignment');
is('one for a later height is not in force yet', (await send(mine(on(next), next.target), next))[0], 'assignment');
is('somebody else\'s is refused', (await send(mine(on(theirs), theirs.target), theirs))[0], 'assignment');
for (const x of [undefined, 'x', 7, 'AB'.repeat(32)]) is(`assignment ${x} is refused without a crash`, (await send(mine(me + ZERO + ZERO, low.target), low, { assignment: x }))[0], 'assignment');
is('solo work commits to none, and weighs nothing', await send(mine(me + ZERO + ZERO, low.target), low, { split: 'solo', assignment: undefined }), ['ok', 0]);
// BIP 54, where the chain enforces it: a coinbase that no block may carry earns nothing
const cb = async (form) => (await send(mine(on(low), low.target, '65', form), low))[0];
is('no BIP 54 on this chain: any lockTime and sequence', await cb({}), 'ok');
k.params.consensusCleanupHeight = 101;
is('BIP 54: lockTime height - 1 and a non-final sequence', await cb({ lockTime: 100, sequence: 0xfffffffe }), 'ok');
is('BIP 54: another lockTime is refused', await cb({ lockTime: 101, sequence: 0xfffffffe }), 'coinbase-locktime');
is('BIP 54: a final sequence is refused', await cb({ lockTime: 100 }), 'coinbase-locktime');
is('BIP 54: solo work too', (await send(mine(me + ZERO + ZERO, low.target), low, { split: 'solo', assignment: undefined }))[0], 'coinbase-locktime');
k.params.consensusCleanupHeight = 102; is('BIP 54: not before its height', await cb({}), 'ok');
delete k.params.consensusCleanupHeight;
// a share for the block after next waits for the chain to catch up: the same one from many connections at once
chain.height = 101; chain.headers[101] = chain.headers[100]; await pool.issueSplit(102); chain.height = 100; let caughtUp; chain.sync = () => (caughtUp ??= new Promise((r) => setTimeout(r, 50)).then(() => { chain.height = 101; }));
const once = mine(on(low), low.target, '66'), many = await Promise.all(Array.from({ length: 8 }, () => send(once, low, { height: 102, split: pool.splits.get(102).event.id })));
is('one hash sent eight times at once is credited once', many.map((x) => x[0]).sort(), [...Array(7).fill('duplicate'), 'ok']);
is('a payout that is not whole bytes cannot register', ['abcde', '00', 'ab'.repeat(101)].map((p) => !!pool.register(c, { descriptor: s.sign(s.randomKey(), { kind: KIND.miner, tags: [], content: { payout: { [pool.chainId]: p } } }) })?.error), [true, true, true]);
process.exit(bad ? 1 : 0);
