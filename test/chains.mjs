// The chain's own proof of work: powOf gives the block id and the hash that is judged, for a SHA256d
// chain (testnet5) and for a BLAKE2b v2 one (testnet4-blake2b), on real headers.
//   node test/chains.mjs
import { loadEngine } from '../lib/engine.mjs';
let bad = 0; const is = (what, got, want) => { const ok = got === want; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${got}, expected ${want}`}`); };

const t5 = await loadEngine('btc:testnet5');
const genesis = t5.k.codec.decode('BlockHeader', '00c0302200000000000000000000000000000000000000000000000000000000000000008de2a6b556ecb56779c34481ede767f09b2ae214f37ab1ad34085b5cb699588c91ebf76affff0f1a31913d65');
const g = t5.powOf(genesis);
is('testnet5: the genesis header hashes to the network\'s genesis', g.blockHash, t5.k.params.genesisHash);
is('testnet5: block id and proof of work are one hash', g.pow, g.blockHash);
is('testnet5: the genesis meets the difficulty floor', g.pow <= t5.k.params.powLimit, true);

const b2 = await loadEngine('btc:testnet4-blake2b');
const v2 = { version: 2684354560, prevBlockHash: '000000002ecf1b4c66de22a214591b3f4c09e84fb3f0fc4713ed8446c7341ef6', merkleRoot: '1aa479bc15972ebb9c1fa81bcc2f7ff4ac3a8d9455bc064a1c244b48546c2a46', timeOnWire: 1797648853, bits: 486604799, nonce: 135519, nonce2: 0, nonce3: 0, extranonce: '000000002082e74bd901000000000001', timeOffset: 0, txCount: 3, flags: 0, xorKeyMaskClearBits: 0, xorKey: '00'.repeat(16), height: 157000, mmRhs: '00'.repeat(32), time: 1797648853 };
is('testnet4-blake2b: block 157000 hashes to its id', b2.powOf(v2).blockHash, '00000000cb3ccfde9db92ea3fa4a51ddbd0b1ae97261ba053d36850ac5b7c88c');
is('testnet4-blake2b: with no mask, the judged hash is the same', b2.powOf(v2).pow, b2.powOf(v2).blockHash);
process.exit(bad ? 1 : 0);
