// The bitcoin-kernel engine (bitcoin-desktop/schema) with the Knots BLAKE2b overlay, from a
// local checkout in Node ($SCHEMA, default ~/bitcoin-desktop/schema) or from jsDelivr in a browser.
// The network decides the proof of work: `powHash` in its parameters, sha256d unless an overlay
// registers another. powOf(header) answers with the chain's own hashes: { blockHash, pow }.
const isNode = typeof process !== 'undefined' && !!process.versions?.node;
export const BASE = isNode
  ? (process.env.SCHEMA ?? `${(await import('node:os')).homedir()}/bitcoin-desktop/schema`)
  : 'https://cdn.jsdelivr.net/gh/bitcoin-desktop/schema@v0.0.27';
const json = async (p) => isNode ? JSON.parse(await (await import('node:fs/promises')).readFile(`${BASE}/${p}`, 'utf8')) : (await fetch(`${BASE}/${p}`)).json();

// Testnet 5 (BIP 95): testnet4's layout with a ~1,000,000 difficulty floor, no minimum-difficulty
// exception, the mainnet retarget (enforce_BIP94 off) and BIP 54 from the first block (timestamps:
// at most two hours back across a retarget). Its genesis is mined at launch; a rehearsal chain may
// also bring its own floor.
export function testnet5Params({ genesis = null, powLimit = null } = {}) {
  return {
    '@id': 'btc:testnet5', '@type': 'btc:NetworkParams', extends: 'btc:testnet4', label: 'testnet5', name: 'testnet5',
    comment: 'Testnet 5 (BIP 95): a raised minimum difficulty, no minimum-difficulty exception, BIP 54 enforced from block 1.',
    magic: '46495645', port: 18353, powLimit: powLimit ?? '0000000000000fffff' + '00'.repeat(23),
    allowMinDifficultyBlocks: false, timewarpFix: true, maxTimewarp: 7200, retargetSeed: 'last', consensusCleanupHeight: 0,
    ...(genesis ? { genesisHash: genesis } : {}),
  };
}

export async function loadEngine(network, { genesis = null, powLimit = null } = {}) {
  const [{ createKernel }, { knotsBlake2b }, pow, hash, nostr, secp] = await Promise.all([
    import(`${BASE}/codec/kernel.js`), import(`${BASE}/codec/overlays/knots-blake2b.js`), import(`${BASE}/codec/pow/knots-header-v2.js`),
    import(`${BASE}/codec/hash.js`), import(`${BASE}/codec/nostr.js`), import(`${BASE}/codec/secp256k1.js`)]);
  // an overlay is loaded only for the networks it defines: its rules (the v2 header from the fork height)
  // would otherwise apply to every chain, and a plain SHA256d header fails them
  const knotsGraph = await json('schema/overlays/knots-blake2b.jsonld');
  const overlays = knotsGraph['@graph'].some((n) => n['@id'] === network) ? [knotsBlake2b(knotsGraph)] : [];
  if (network === 'btc:testnet5') overlays.push({ graph: { '@graph': [testnet5Params({ genesis, powLimit })] } });
  const k = createKernel({ core: await json('schema/core.jsonld'), proof: await json('schema/proof.jsonld'), script: await json('schema/script.jsonld'), chain: await json('schema/chain.jsonld'), validate: await json('schema/validate.jsonld'), network, overlays });
  // the BLAKE2b v2 header's block id and proof-of-work hash differ; under sha256d they are one hash
  const powOf = k.params.powHash === pow.POW_HASH_NAME
    ? (h) => { const d = pow.hashHeaderV2Detailed(h); return { blockHash: d.blockHash, pow: d.blake2b2 }; }
    : (h) => { const b = k.codec.blockHash(h); return { blockHash: b, pow: b }; };
  return { k, pow, powOf, hash, nostr, secp };
}
