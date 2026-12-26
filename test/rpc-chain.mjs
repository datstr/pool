// RpcChain against a stand-in node: waits for a node that is not ready, gives up on one that hangs,
// follows a reorg deeper than one block, refuses another chain, and reads its own section of bitcoin.conf.
//   node test/rpc-chain.mjs
import http from 'node:http'; import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { RpcChain, readConf } from '../lib/chain.mjs';
let bad = 0; const is = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`}`); };
let chain = ['g', 'a1', 'a2', 'a3', 'a4'], loading = 2, hang = false, failAt = null;
const node = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)).on('end', () => {
  if (hang) return;
  const { method, params } = JSON.parse(b), answer = (result, error = null) => res.end(JSON.stringify({ result, error }));
  if (loading > 0) { loading--; return answer(null, { code: -28, message: 'Loading block index' }); }
  if (method === 'getbestblockhash') return answer(chain.at(-1));
  if (method === 'getblockhash' && params[0] === failAt) return answer(null, { code: -1, message: 'failing' });
  if (method === 'getblockhash') return answer(chain[params[0]]);
  return answer(params[1] === false ? params[0] : { height: chain.indexOf(params[0]) });
}); });
await new Promise((r) => node.listen(0, '127.0.0.1', r)); const port = node.address().port;
const dir = mkdtempSync(join(tmpdir(), 'rpc-chain-')), conf = join(dir, 'bitcoin.conf');
writeFileSync(conf, `rpcuser=u\nrpcpassword=p\n[testnet5]\nrpcport=${port}\n[main]\nrpcport=1\n`);
const make = (genesisHash, log = () => {}) => new RpcChain({ params: { genesisHash }, codec: { decode: (_, hex) => ({ hex }) } }, conf, { subdir: 'testnet5', pollMs: 1e6, retryMs: 20, timeoutMs: 200, log });

const held = () => c.hashes.slice(0, c.height + 1);
let waits = 0; const c = await make('g', (l) => { if (/waiting/.test(l)) waits++; }).start();
is('waits for a node that is still loading', [waits, c.height], [2, 4]);
chain = ['g', 'a1', 'b2', 'b3', 'b4', 'b5']; await c.sync();
is('a reorg three blocks deep is followed all the way back', c.hashes, chain);
is('an orphaned block is not on the chain, its replacement is', [c.hasBlock('a3'), c.hasBlock('b3')], [false, true]);
chain = ['g', 'a1', 'b2']; await c.sync();
is('a shorter chain leaves nothing above its tip', [c.height, c.hasBlock('b5')], [2, false]);
chain = ['g', 'x1', 'x2']; failAt = 1; await c.sync().catch(() => {}); const whole = held(); failAt = null; await c.sync();
is('a node failing halfway through a reorg changes nothing until it is read whole', [whole, held()], [['g', 'a1', 'b2'], chain]);
hang = true; is('a node that hangs is given up on', await c.sync().then(() => 'answered', (e) => e.name), 'TimeoutError');
hang = false; chain.push('b3'); await c.sync(); is('and followed again once it answers', c.height, 3);
is('a node on another chain is refused', await make('other').start().then(() => 'started', (e) => /another chain/.test(e.message)), true);
is('bitcoin.conf: own section first, then the common lines', readConf('rpcuser=u\nrpcport=1\n[main]\nrpcport=2\n[testnet5]\nrpcport=3\nrpcport=4', 'testnet5'), { rpcuser: 'u', rpcport: '3' });
c.stop(); node.close(); node.closeAllConnections(); rmSync(dir, { recursive: true });
process.exit(bad ? 1 : 0);
