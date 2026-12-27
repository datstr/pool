// What the coordinator asks about the chain, answered by a blaketestnode over its HTTP API and
// tip stream: no full node anywhere. Keeps the current retarget epoch of headers, and what the rules
// ask of the one before, so a share's header can be judged with the engine's own header rules
// (difficulty, timestamps, proof of work).
const MTP = 11; // headers behind a block that its median time past is taken from
export class NodeChain {
  constructor(k, url, { log = () => {}, interval = 2016 } = {}) { Object.assign(this, { k, url: url.replace(/\/$/, ''), log, interval }); this.headers = []; this.hashes = []; this.height = -1; this.listeners = new Set(); }
  async json(p) { const r = await fetch(`${this.url}${p}`, { cache: 'no-store' }); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); }
  status() { return this.json('/status.json'); } // { height, hash } of the node's tip
  async start() {
    const st = await this.status();
    const epochStart = Math.floor(st.height / this.interval) * this.interval;
    await this.keepBefore(epochStart);
    for (let h = epochStart; h <= st.height; h++) this.keep(h, await this.fetchHeader(h));
    this.height = st.height; this.hash = st.hash;
    this.log(`chain: node at ${st.height} ${st.hash.slice(0, 16)}…, ${this.headers.filter(Boolean).length} headers held`);
    this.connect();
    return this;
  }
  // of the period before: its first header, which the retarget is computed from, and its last ones. A node that
  // holds headers only from its own epoch start answers 404; the rules that need them are then skipped, as before
  async keepBefore(epochStart) {
    if (epochStart === 0) return;
    const heights = [epochStart - this.interval]; for (let h = epochStart - MTP; h < epochStart; h++) heights.push(h);
    try { for (const h of heights) this.keep(h, await this.fetchHeader(h)); } catch (e) { if (!/: 404$/.test(e.message)) throw e; this.log(`chain: the node has no headers before ${epochStart}; a block at that height is judged without its difficulty rule`); }
  }
  fetchHeader(h) { return this.json(`/header/${h}`); } // { hash, header }
  keep(h, d) { this.headers[h] = d.header; this.hashes[h] = d.hash; }
  // follow the node: on every block, refresh from the node's height (handles reorgs by re-reading)
  connect() {
    let ws; try { ws = new WebSocket(`${this.url.replace(/^http/, 'ws')}/tip`); } catch { return setTimeout(() => this.connect(), 5000); }
    ws.onmessage = (m) => { try { const d = JSON.parse(m.data); if (d.type === 'block' || d.type === 'tip') this.sync().catch((e) => this.log(`chain: ${e.message}`)); } catch {} };
    ws.onclose = () => setTimeout(() => this.connect(), 5000); ws.onerror = () => {};
    this.poll = setInterval(() => this.sync().catch(() => {}), 10_000);
  }
  sync() { return (this.syncing ??= this.#sync().finally(() => { this.syncing = null; })); }
  async #sync() {
    const st = await this.status();
    if (st.height === this.height && st.hash === this.hash) return;
    // walk back to the last height whose hash we agree on (or the first we never held), then forward;
    // nothing is stored until all of it is read, so a node failing halfway leaves the old view whole
    const read = new Map(); let from = Math.min(st.height, this.height);
    while (from > 0 && this.hashes[from]) { const d = await this.fetchHeader(from); if (this.hashes[from] === d.hash) break; read.set(from, d); from--; }
    for (let h = this.height + 1; h <= st.height; h++) read.set(h, await this.fetchHeader(h));
    for (const [h, d] of read) this.keep(h, d);
    for (let h = st.height + 1; h <= this.height; h++) { delete this.headers[h]; delete this.hashes[h]; }
    const prev = this.height; this.height = st.height; this.hash = st.hash;
    for (const cb of this.listeners) Promise.resolve().then(() => cb({ height: st.height, hash: st.hash, prev })).catch((e) => this.log(`tip listener: ${e.message}`));
  }
  onTip(cb) { this.listeners.add(cb); }
  hashAt(h) { return this.hashes[h] ?? null; }
  hasBlock(hash) { return this.hashes.includes(hash); }
  // judge a header at height h with the engine's rules against our chain; true if it is a valid next block header
  judge(header, h) {
    const epochStart = Math.floor(h / this.interval) * this.interval;
    if (h > epochStart && !this.headers[h - 1]) return { ok: null, reason: `no header ${h - 1}` };
    // the headers held without a gap behind it: a rule that needs one further back is skipped by the engine
    const prevContext = []; for (let i = h - 1; i >= Math.max(0, epochStart - MTP) && this.headers[i]; i--) prevContext.push(this.headers[i]);
    const first = h === epochStart ? this.headers[h - this.interval] : null; // the retarget is computed from it
    const [v] = this.k.headers.validateChain([header], { startHeight: h, prevContext: prevContext.reverse(), epochFirsts: first ? { [h - this.interval]: first } : {}, now: Math.floor(Date.now() / 1000) });
    return { ok: v.ok, failed: v.results.filter((r) => r.ok === false).map((r) => r.rule) };
  }
  // the network target for a block at height h, from the rule the engine applies to the header it is judging
  stop() { clearInterval(this.poll); }
}

// a bitcoin.conf as one chain sees it: that chain's section first, then the lines before any section;
// where a key is repeated the first one counts, as in Core
export function readConf(text, chain) {
  const own = {}, common = {}; let into = common;
  for (const raw of text.split('\n')) {
    const l = raw.replace(/#.*/, '').trim(), section = /^\[(.+)\]$/.exec(l), i = l.indexOf('=');
    if (section) into = section[1] === chain ? own : null;
    else if (into && i > 0) into[l.slice(0, i).trim()] ??= l.slice(i + 1).trim();
  }
  return { ...common, ...own };
}

// The same answers from a Bitcoin Core (or Knots) node over JSON-RPC, for chains with no
// blaketestnode: the tip by polling, headers as raw hex decoded by the engine. The RPC endpoint
// and credentials come from the node's bitcoin.conf (rpcport, rpcconnect, datadir and its cookie, or
// rpcuser/rpcpassword); `subdir` is the chain's directory under the datadir (testnet5, testnet4, ...).
export class RpcChain extends NodeChain {
  constructor(k, confPath, { subdir = '', log = () => {}, interval = 2016, pollMs = 2000, retryMs = 5000, timeoutMs = 10_000 } = {}) { super(k, 'rpc:', { log, interval }); Object.assign(this, { confPath, subdir, pollMs, retryMs, timeoutMs }); }
  // a node still loading, or not up yet, is waited for; a wrong configuration or another chain is an error
  async start() {
    await this.configure();
    for (;;) {
      let genesis; try { genesis = await this.rpc('getblockhash', 0); } catch (e) { this.log(`chain: waiting for the node: ${e.message}`); await new Promise((r) => setTimeout(r, this.retryMs)); continue; }
      const want = this.k.params.genesisHash;
      if (want && genesis !== want) throw new Error(`the node at ${this.endpoint.url} is on another chain: its genesis is ${genesis}, not ${want}`);
      try { return await super.start(); } catch (e) { this.log(`chain: ${e.message}, trying again`); await new Promise((r) => setTimeout(r, this.retryMs)); }
    }
  }
  async configure() {
    const { readFile } = await import('node:fs/promises'); const { homedir } = await import('node:os');
    const home = (p) => p.replace(/^~/, homedir());
    const conf = readConf(await readFile(home(this.confPath), 'utf8'), this.subdir || 'main');
    if (!conf.rpcport) throw new Error(`${this.confPath} has no rpcport for ${this.subdir || 'main'}`);
    const auth = conf.rpcuser ? `${conf.rpcuser}:${conf.rpcpassword}` : null;
    this.endpoint = { url: `http://${conf.rpcconnect ?? '127.0.0.1'}:${conf.rpcport}/`, auth, cookie: `${home(conf.datadir ?? '~/.bitcoin')}/${this.subdir ? this.subdir + '/' : ''}.cookie` };
  }
  async rpc(method, ...params) {
    const { readFile } = await import('node:fs/promises');
    const auth = this.endpoint.auth ?? (await readFile(this.endpoint.cookie, 'utf8')).trim(); // re-read: the cookie changes when the node restarts
    const r = await fetch(this.endpoint.url, { method: 'POST', signal: AbortSignal.timeout(this.timeoutMs), headers: { authorization: 'Basic ' + Buffer.from(auth).toString('base64'), 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '1.0', id: 1, method, params }) });
    if (r.status === 401) throw new Error('the node refused the RPC credentials');
    const j = await r.json(); if (j.error) throw new Error(`${method}: ${j.error.message}`); return j.result;
  }
  async status() { const hash = await this.rpc('getbestblockhash'); const { height } = await this.rpc('getblockheader', hash); return { height, hash }; }
  async fetchHeader(h) { const hash = await this.rpc('getblockhash', h); const hex = await this.rpc('getblockheader', hash, false); return { hash, header: this.k.codec.decode('BlockHeader', hex) }; }
  connect() { this.poll = setInterval(() => this.sync().catch((e) => this.log(`chain: ${e.message}`)), this.pollMs); }
}
