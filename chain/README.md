# Verisa contracts

Solidity 0.8.24, Hardhat. Target: Robinhood Chain mainnet (4663). Stake token: USDG `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` (6 decimals).

    npm install
    npx hardhat test      # 12 tests

## Contracts

**ProviderRegistry**
- `register(modelId, endpointInfo, stake)` — min 500 USDG per (provider, model)
- `topUp`, `requestExit` (7-day delay), `withdraw` (within 2 days after the delay, then the request lapses); neither while any flag is open
- `badge(provider, modelId)` → `(status, stake, lastEpochChecked)`; status `None | Passing | Flagged | Slashed`
- status changes and slashing only from `Verdicts`

**EpochBook**
- `openEpoch(probeSetHash, revealAfter)` — aggregator; stores blockhash seed for off-chain probe assignment
- `revealProbeSet(epochId, uri)` — after `revealAfter`; anyone checks keccak256(file) == probeSetHash

**Verdicts**
- `postResult(epochId, provider, modelId, dataRoot, nProbes, nHunters, scoreE6, flagged)` — aggregator; one per (epoch, provider, model); a flag needs ≥200 probes and ≥3 hunters
- unregistered endpoints are recorded (independent check) and never slashable
- `dispute(resultId, evidenceUri)` — provider, within 24h
- `resolve(resultId, upheld)` — arbiter; upheld clears the flag
- `expireDispute(resultId)` — anyone, 14 days after the window if the arbiter never answered: the flag is cleared
- `slash(resultId)` — anyone, after the window or a rejected dispute: 20% of stake, 50% to the epoch hunter pool, 50% to treasury
- `setHunterRoot(epochId, root)` + `claim(epochId, cumulativeAmount, proof)` — OpenZeppelin StandardMerkleTree leaves `(address, uint256)`; cumulative so roots can be updated; payouts capped by the epoch pool

## Trust points (state these on the web)
- Aggregator posts results computed off-chain. Data (`dataRoot`) and scripts are public so anyone can recompute.
- Arbiter resolves disputes. Start with a public address, move to a multisig.
- Owner can rotate aggregator/arbiter/treasury (`setRoles`). Use a multisig as owner before stakes are live.

## Known limits
- A provider that requested exit before a flag lands can withdraw once the delay passes if no flag is posted by then. The aggregator must post each epoch's results inside the 7-day exit delay.
- Statistics are not verified on-chain.

## Deploy (later, by the user)
Create a fresh deployer wallet in your own terminal. Never commit or share the key.

    DEPLOYER_KEY=... AGGREGATOR=0x... ARBITER=0x... TREASURY=0x... \
      npx hardhat run scripts/deploy.js --network robinhood

Then verify the sources on Sourcify.
