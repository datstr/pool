// A master's signed minimum difficulty (`minDifficulty` in its descriptor): the assignment honours it from
// the start, at once when it is raised, and through vardiff; only the master can set it.
//   node test/minimum.mjs
import { loadEngine } from '../lib/engine.mjs'; import { makeSigner } from '../lib/nostr.mjs'; import { Pool, KIND } from '../pool.mjs'; import { difficultyOf } from '../lib/split.mjs';
let bad = 0; const is = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`}`); };
const engine = await loadEngine('btc:testnet4-blake2b'), s = makeSigner(engine), now = () => Math.floor(Date.now() / 1000);
const chain = { height: 9, hash: 'x', headers: { 9: { bits: 0x1a0fffff } }, onTip() {} }; // network difficulty about 1,048,577
const pool = new Pool({ engine, chain, key: s.randomKey(), store: { read: () => null, append() {}, write() {} }, params: { minDifficulty: 1024, startDifficulty: 16384 } });
const conn = () => ({ sent: [], identities: new Set(), send(m) { this.sent.push(m); } }), c = conn(); pool.clients.add(c);
let clock = now() - 1000;
const desc = (key, extra = {}) => s.sign(key, { kind: KIND.miner, tags: [], created_at: clock++, content: { payout: { [pool.chainId]: '0014' + '11'.repeat(20) }, ...extra } });
const at = (key) => Math.round(difficultyOf(pool.currentAssignment(s.pubkeyOf(key)).target));
const vardiff = async (key, shares) => { // the current assignment is old, and this many shares came in under it
  const a = pool.currentAssignment(s.pubkeyOf(key)); a.at = now() - 400; pool.shares = Array.from({ length: shares }, (_, i) => ({ master: a.master, assignment: a.id, at: now() - 200 + i, weight: 1 })); pool.lastRetarget = 0; await pool.retargetAssignments(); };

const plain = s.randomKey(), rig = s.randomKey(), big = s.randomKey();
pool.register(c, { descriptor: desc(plain) }); is('without a minimum: the pool\'s start difficulty', at(plain), 16384);
await vardiff(plain, 1); is('without a minimum: a slow miner is walked down as before', at(plain) < 16384, true);
pool.register(c, { descriptor: desc(rig, { minDifficulty: 500000 }) }); is('with a minimum: the first assignment is at it', at(rig), 500000);
await vardiff(rig, 1); is('vardiff does not go below it for a slow rig', at(rig), 500000);
await vardiff(rig, 0); is('nor for a silent one', at(rig), 500000);
await vardiff(rig, 72); is('vardiff still goes above it', at(rig) > 500000, true);
pool.register(c, { descriptor: desc(plain, { minDifficulty: 300000 }) }); is('a minimum stated later applies at once', at(plain), 300000);
pool.register(c, { descriptor: desc(plain) }); await vardiff(plain, 1); is('and is gone once a newer descriptor drops it', at(plain) < 300000, true);
const late = s.randomKey(), real = chain.headers[9]; chain.headers[9] = { bits: 0x1d00ffff }; // the tip is a minimum-difficulty block
pool.register(c, { descriptor: desc(late, { minDifficulty: 500000 }) }); const low = at(late); chain.headers[9] = real; await vardiff(late, 20);
is('registered while blocks were easy: raised to it once they are not, whatever the rate', [low < 500000, at(late)], [true, 500000]);
pool.register(c, { descriptor: desc(big, { minDifficulty: 5e9 }) }); is('never above what a block takes', at(big), Math.round(pool.networkDifficulty()));
for (const m of [-1, 'x', null, 0]) { const k = s.randomKey(); pool.register(c, { descriptor: desc(k, { minDifficulty: m }) }); is(`a minimum of ${m} is ignored`, at(k), 16384); }
const forged = { ...desc(rig), content: JSON.stringify({ payout: '0014' + '11'.repeat(20), minDifficulty: 1e6 }) };
is('somebody else cannot set it', /signed/.test(pool.register(c, { descriptor: forged }).error ?? ''), true);
clearInterval(pool.timer); process.exit(bad ? 1 : 0);
