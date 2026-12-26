# Run your own pool

From nothing to a pool a mining rig can connect to, on testnet5. Each step ends with a check: do not go on until it passes.

**Only want to mine?** Then you need none of this. Point your rig at a pool that is already running, with your testnet5 address as the worker name.

| Piece | What it does |
|---|---|
| Bitcoin Core node | follows the chain, hands out block templates, takes the blocks you find |
| Engine | the chain's rules, shared by the pool and the gateway |
| Pool | counts everybody's work and decides how a block is split |
| Gateway | what rigs connect to |

## What you need

- A Linux computer that stays on. These steps were tried on Ubuntu.
- `git`, `nc` and [Node.js](https://nodejs.org) (tried with version 24). There are no npm packages to install.
- A testnet5 address (`tb1…`) from a wallet whose key you hold.
- For rigs outside your network: a public address and one open port.

## 1. The node

No released version of Bitcoin Core knows testnet5 yet. Build it from the [pull request that adds it](https://github.com/bitcoin/bitcoin/pull/35861). First install the build tools listed in Bitcoin Core's [Unix build notes](https://github.com/bitcoin/bitcoin/blob/master/doc/build-unix.md). No wallet is needed.

```
mkdir -p ~/testnet5/data && cd ~/testnet5
git init -q core && cd core
git fetch --depth 1 https://github.com/bitcoin/bitcoin 2d6cb5228839e45c2f4de29e1d82a904c9bfa7b5
git checkout -q FETCH_HEAD
cmake -B build -DENABLE_WALLET=OFF -DENABLE_IPC=OFF -DBUILD_TESTS=OFF
cmake --build build -j 4
```

Put this in `~/testnet5/bitcoin.conf`, with your own home folder in `datadir`:

```
chain=testnet5
datadir=/home/YOU/testnet5/data
server=1
[testnet5]
rpcbind=127.0.0.1
rpcallowip=127.0.0.1
rpcport=18352
```

Start it:

```
~/testnet5/core/build/bin/bitcoind -conf=$HOME/testnet5/bitcoin.conf -daemon
```

**Check.** `initialblockdownload` must be `false`, and `blocks` equal to `headers`:

```
~/testnet5/core/build/bin/bitcoin-cli -conf=$HOME/testnet5/bitcoin.conf getblockchaininfo
```

## 2. The engine, the pool and the gateway

The engine is looked for in `~/bitcoin-desktop/schema`. To keep it elsewhere, set `SCHEMA` to its folder for both programs.

```
cd ~
git clone --depth 1 -b v0.0.27 https://github.com/bitcoin-desktop/schema bitcoin-desktop/schema
git clone https://github.com/datstr/pool datstr/pool
git clone https://github.com/datstr/spec datstr/spec
```

The gateway is in `datstr/spec/gateway`.

**Check.** This prints `ok`:

```
ls ~/bitcoin-desktop/schema/codec/kernel.js ~/datstr/pool/serve.mjs ~/datstr/spec/gateway/serve.mjs && echo ok
```

## 3. Start the pool

```
node ~/datstr/pool/serve.mjs --rpc-conf ~/testnet5/bitcoin.conf --network btc:testnet5 --port 3411 \
  --min-difficulty 1024 --start-difficulty 16384 --window-max-age 86400
```

Leave it running and open another terminal. On its first run it writes its key to `~/.datstr/`. Back that folder up and never share it: it is the pool's identity and its records.

**Check.** This prints the pool's details:

```
curl -s http://127.0.0.1:3411/pool.json
```

## 4. Start the gateway

Replace `YOUR_ADDRESS` with your testnet5 address. A rig that gives an address as its worker name is paid there; work that names no address is paid to yours.

```
node ~/datstr/spec/gateway/serve.mjs --conf ~/testnet5/bitcoin.conf --network btc:testnet5 \
  --pay YOUR_ADDRESS --port 3371 --api 3372 --diff 16384 --vardiff-min 4096 --pool ws://127.0.0.1:3411/ws
```

To mine alone, without a pool, skip step 3 and leave out `--pool …`.

**Check.** The gateway prints `pool: connected`, and http://127.0.0.1:3372/ shows its status.

## 5. Pretend to be a rig

```
(printf '{"id":1,"method":"mining.subscribe","params":["check"]}\n{"id":2,"method":"mining.authorize","params":["YOUR_ADDRESS","x"]}\n'; sleep 3) | nc 127.0.0.1 3371
```

**Check.** The answer has `"id":2,"result":true`, then a `mining.set_difficulty` and a `mining.notify`. That last one is work: the pool is ready.

## 6. Let rigs reach it

Open port 3371 to the outside, in your firewall and your router. Keep 3411, 3372 and the node's 18352 closed. Then run step 5 again **from another network**, with your public address in place of `127.0.0.1`.

In the rig, or on the rental site:

| Setting | Value |
|---|---|
| Host | your public address, port 3371 |
| Worker | the testnet5 address to pay |
| Password | `d=500000`, or `x` to let the pool choose |

`d=` is the least difficulty the rig wants. About 2,300 for each TH/s gives a share every ten seconds, so 500000 suits a rig of around 200 TH/s. The pool rounds it up to the next 1, 2 or 5 followed by zeros: 550000 becomes 1000000.

## 7. Keep it running

A closed terminal stops the programs. Run the node, the pool and the gateway under something that restarts them, such as systemd or pm2, and check that they come back after a reboot.

## Before you pay for a rig

- **Do not restart or change anything while a rented rig is mining.** A rig that loses its pool, even for seconds, may go elsewhere and not come back by itself.
- **Have a second gateway ready** and list it as the rental's backup pool. Give it its own ports and its own key (`--key-file ~/.datstr/second.key`): two gateways with the same key can hand out the same work.
- **Run the same version everywhere.** A gateway and a pool of different versions can refuse each other's shares.
- **Try a short, cheap rental first.**

## When something is wrong

| You see | Look at |
|---|---|
| `on another chain` | the node is not on testnet5: `chain=testnet5` in `bitcoin.conf` |
| `refused our credentials (401)` | `datadir` in `bitcoin.conf` is not the folder the node uses |
| `Cannot find module … bitcoin-desktop/schema` | the engine is not where step 2 puts it |
| `holding: waiting for the coordinator's split` for more than a few seconds | the pool is not running, or `--pool` has the wrong port |
| Step 5 works here but not from outside | the firewall or the router |
| The rig's speed jumps about | normal over a few minutes: a pool sees shares, and they come by luck. Judge it over half an hour |
