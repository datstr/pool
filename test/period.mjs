// The first block of a difficulty period is judged against the retarget, also when the pool started there:
// it holds what the rules ask of the period before. Real hashes on an easy chain that does retarget.
//   node test/period.mjs
import { loadEngine } from '../lib/engine.mjs'; import { NodeChain } from '../lib/chain.mjs';
let bad = 0; const is = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`}`); };
const { k } = await loadEngine('btc:regtest'), EASY = 0x207fffff, I = 2016, now = Math.floor(Date.now() / 1000), T0 = now - I * 300 - 5000;
Object.assign(k.headers.params, { powNoRetargeting: false, allowMinDifficultyBlocks: false, difficultyAdjustmentInterval: I, targetTimespan: I * 600 }); k.headers.interval = I;
const mine = (prev, time, bits) => { const h = { version: 0x20000000, prevBlockHash: prev, merkleRoot: '11'.repeat(32), time, bits, nonce: 0 }; while (!k.codec.checkProofOfWork(h)) h.nonce++; return h; };
// a period of blocks every 300 seconds, twice too fast, then the first block of the next at half the target
const blocks = []; let prev = '00'.repeat(32); const add = (h) => { prev = k.codec.blockHash(h); blocks.push({ hash: prev, header: h }); };
for (let h = 0; h < I; h++) add(mine(prev, T0 + h * 300, EASY));
const atEnd = prev, HARD = k.headers.expectedBits(blocks[I - 1].header, I - 1, blocks[0].header), time = T0 + I * 300;
const good = mine(atEnd, time, HARD), easy = mine(atEnd, time, EASY), old = mine(atEnd, blocks[I - 6].header.time, HARD); add(good); add(mine(prev, time + 300, HARD));
const start = (tip, oldest = 0) => { const c = new NodeChain(k, 'http://node'); c.status = async () => ({ height: tip, hash: blocks[tip].hash }); c.connect = () => {}; c.asked = 0;
  c.fetchHeader = async (h) => { c.asked++; if (h < oldest) throw new Error(`/header/${h}: 404`); return blocks[h]; }; return c.start(); };
const rule = (j) => [j.ok, ...(j.failed ?? []).map((r) => r.replace('btc:rule-header-', ''))];

is('the retarget makes this chain harder', k.codec.expandCompact(HARD) < k.codec.expandCompact(EASY), true);
let c = await start(I - 1);
is('next block of a new period, right bits: a block', rule(c.judge(good, I)), [true]);
is('made-up easy bits: not a block', rule(c.judge(easy, I)), [false, 'difficulty']);
is('a time not past the median: not a block', rule(c.judge(old, I)), [false, 'mtp']);
for (const tip of [I, I + 1]) { c = await start(tip); is(`a pool started ${tip - I} blocks into the period judges its first block the same`, [rule(c.judge(good, I)), rule(c.judge(easy, I)), rule(c.judge(old, I))], [[true], [false, 'difficulty'], [false, 'mtp']]); }
is('asking for 12 headers of the period before, not all of it', c.asked, 12 + 2);
is('and early blocks of a period get their median time too', rule(c.judge(mine(good && blocks[I].hash, blocks[I - 6].header.time, HARD), I + 1)), [false, 'mtp']);
c = await start(I); is('the last block of the period before is still judged after a start in the new one', rule(c.judge(blocks[I - 1].header, I - 1)), [true]);
is('with the bits of its own period only', rule(c.judge(mine(blocks[I - 2].hash, time, HARD), I - 1)), [false, 'difficulty']);
const ahead = (s) => rule(c.judge(mine(atEnd, now + s, HARD), I)); is('a time up to two hours ahead is a block, three is not', [ahead(7100), ahead(10800)], [[true], [false, 'time-future']]);
c = await start(I, I); is('a node with nothing before the period still starts, and a good block passes', rule(c.judge(good, I)), [true]);
let err = null; const f = new NodeChain(k, 'http://node'); f.status = async () => ({ height: I, hash: blocks[I].hash }); f.fetchHeader = async () => { throw new Error('timed out'); }; await f.start().catch((e) => (err = e.message)); is('any other failure to read them is an error, not a skipped rule', err, 'timed out');
process.exit(bad ? 1 : 0);
