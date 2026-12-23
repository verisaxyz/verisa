const { expect } = require("chai");
const { ethers } = require("hardhat");
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");

const U = (n) => ethers.parseUnits(String(n), 6); // USDG has 6 decimals
const DAY = 24 * 3600;
const MODEL = ethers.id("moonshotai/kimi-k3");
const ROOT = ethers.id("raw-answers-root");
const PROBE_SET = ethers.id("probe-set-epoch-1");

async function increase(seconds) {
  await ethers.provider.send("evm_increaseTime", [seconds]);
  await ethers.provider.send("evm_mine", []);
}
async function now() {
  return (await ethers.provider.getBlock("latest")).timestamp;
}

async function deploy() {
  const [owner, aggregator, arbiter, treasury, provider, provider2, h1, h2, h3, stranger] = await ethers.getSigners();
  const usdg = await (await ethers.getContractFactory("MockUSDG")).deploy();
  const registry = await (await ethers.getContractFactory("ProviderRegistry")).deploy(usdg, U(500), owner);
  const book = await (await ethers.getContractFactory("EpochBook")).deploy(owner, aggregator);
  const verdicts = await (await ethers.getContractFactory("Verdicts")).deploy(
    usdg, registry, book, owner, aggregator, arbiter, treasury
  );
  await registry.setVerdicts(verdicts);

  for (const p of [provider, provider2]) {
    await usdg.mint(p, U(10_000));
    await usdg.connect(p).approve(registry, ethers.MaxUint256);
  }
  return { usdg, registry, book, verdicts, owner, aggregator, arbiter, treasury, provider, provider2, h1, h2, h3, stranger };
}

async function openEpoch(book, aggregator) {
  await book.connect(aggregator).openEpoch(PROBE_SET, (await now()) + 7 * DAY);
  return 1n;
}

// Status enum: 0 None, 1 Passing, 2 Flagged, 3 Slashed
describe("Verisa contracts", function () {
  it("happy path: register, pass an epoch, badge shows Passing, reveal probe set", async () => {
    const { registry, book, verdicts, aggregator, provider } = await deploy();
    await registry.connect(provider).register(MODEL, "https://api.example-provider.test/v1", U(600));
    let [status, stake] = await registry.badge(provider, MODEL);
    expect(status).to.equal(0n);
    expect(stake).to.equal(U(600));

    const epochId = await openEpoch(book, aggregator);
    await expect(
      verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ROOT, 300, 4, 12_000, false)
    ).to.emit(verdicts, "ResultPosted");

    let last;
    [status, stake, last] = await registry.badge(provider, MODEL);
    expect(status).to.equal(1n);
    expect(last).to.equal(epochId);

    await expect(book.connect(aggregator).revealProbeSet(epochId, "ipfs://set")).to.be.revertedWithCustomError(book, "TooEarly");
    await increase(7 * DAY + 1);
    await book.connect(aggregator).revealProbeSet(epochId, "ipfs://set");
    expect((await book.epoch(epochId)).revealUri).to.equal("ipfs://set");
  });

  it("unregistered endpoints are recorded but can never be slashed", async () => {
    const { book, verdicts, aggregator, stranger } = await deploy();
    const epochId = await openEpoch(book, aggregator);
    await verdicts.connect(aggregator).postResult(epochId, stranger, MODEL, ROOT, 300, 3, 900_000, true);
    const r = await verdicts.result(1);
    expect(r.registered).to.equal(false);
    await increase(DAY + 1);
    await expect(verdicts.slash(1)).to.be.revertedWithCustomError(verdicts, "NotRegistered");
  });

  it("dispute upheld: flag is cleared, no slash", async () => {
    const { registry, book, verdicts, aggregator, arbiter, provider } = await deploy();
    await registry.connect(provider).register(MODEL, "endpoint", U(1000));
    const epochId = await openEpoch(book, aggregator);
    await verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ROOT, 250, 3, 800_000, true);
    expect((await registry.badge(provider, MODEL))[0]).to.equal(2n);

    await verdicts.connect(provider).dispute(1, "ipfs://attested-logs");
    await verdicts.connect(arbiter).resolve(1, true);
    expect((await registry.badge(provider, MODEL))[0]).to.equal(1n);
    await increase(DAY + 1);
    await expect(verdicts.slash(1)).to.be.revertedWithCustomError(verdicts, "WrongState");
    expect((await registry.badge(provider, MODEL))[1]).to.equal(U(1000));
  });

  it("dispute rejected: anyone slashes 20%, half to hunters, half to treasury", async () => {
    const { usdg, registry, book, verdicts, aggregator, arbiter, treasury, provider, stranger } = await deploy();
    await registry.connect(provider).register(MODEL, "endpoint", U(1000));
    const epochId = await openEpoch(book, aggregator);
    await verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ROOT, 300, 5, 950_000, true);
    await verdicts.connect(provider).dispute(1, "ipfs://evidence");
    await verdicts.connect(arbiter).resolve(1, false);

    await expect(verdicts.connect(stranger).slash(1))
      .to.emit(verdicts, "SlashExecuted")
      .withArgs(1, U(200), U(100), U(100));
    const [status, stake] = await registry.badge(provider, MODEL);
    expect(status).to.equal(3n);
    expect(stake).to.equal(U(800));
    expect(await usdg.balanceOf(treasury)).to.equal(U(100));
    expect(await verdicts.hunterPool(epochId)).to.equal(U(100));
    await expect(verdicts.slash(1)).to.be.revertedWithCustomError(verdicts, "WrongState");
  });

  it("undisputed flag: slash only after the 24h window", async () => {
    const { registry, book, verdicts, aggregator, provider } = await deploy();
    await registry.connect(provider).register(MODEL, "endpoint", U(500));
    const epochId = await openEpoch(book, aggregator);
    await verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ROOT, 200, 3, 700_000, true);
    await expect(verdicts.slash(1)).to.be.revertedWithCustomError(verdicts, "WindowOpen");
    await increase(DAY + 1);
    await expect(verdicts.connect(provider).dispute(1, "late")).to.be.revertedWithCustomError(verdicts, "WindowClosed");
    await verdicts.slash(1);
    expect((await registry.badge(provider, MODEL))[1]).to.equal(U(400));
  });

  it("hunters claim their share with a Merkle proof, once, within the pool", async () => {
    const { usdg, registry, book, verdicts, aggregator, provider, h1, h2, h3, stranger } = await deploy();
    await registry.connect(provider).register(MODEL, "endpoint", U(1000));
    const epochId = await openEpoch(book, aggregator);
    await verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ROOT, 300, 3, 990_000, true);
    await increase(DAY + 1);
    await verdicts.slash(1); // pool = 100 USDG

    const values = [
      [h1.address, U(50).toString()],
      [h2.address, U(30).toString()],
      [h3.address, U(20).toString()],
    ];
    const tree = StandardMerkleTree.of(values, ["address", "uint256"]);
    await verdicts.connect(aggregator).setHunterRoot(epochId, tree.root);

    const proofFor = (addr) => {
      for (const [i, v] of tree.entries()) if (v[0] === addr) return tree.getProof(i);
    };
    await verdicts.connect(h1).claim(epochId, U(50), proofFor(h1.address));
    expect(await usdg.balanceOf(h1)).to.equal(U(50));
    await expect(verdicts.connect(h1).claim(epochId, U(50), proofFor(h1.address)))
      .to.be.revertedWithCustomError(verdicts, "NothingToClaim");
    await expect(verdicts.connect(stranger).claim(epochId, U(50), proofFor(h1.address)))
      .to.be.revertedWithCustomError(verdicts, "BadProof");
    await expect(verdicts.connect(h2).claim(epochId, U(31), proofFor(h2.address)))
      .to.be.revertedWithCustomError(verdicts, "BadProof");
    await verdicts.connect(h2).claim(epochId, U(30), proofFor(h2.address));
    await verdicts.connect(h3).claim(epochId, U(20), proofFor(h3.address));
    expect(await verdicts.hunterPaid(epochId)).to.equal(U(100));
  });

  it("a root that promises more than the pool cannot drain other funds", async () => {
    const { registry, book, verdicts, aggregator, provider, h1 } = await deploy();
    await registry.connect(provider).register(MODEL, "endpoint", U(1000));
    const epochId = await openEpoch(book, aggregator);
    await verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ROOT, 300, 3, 990_000, true);
    await increase(DAY + 1);
    await verdicts.slash(1); // pool = 100
    const tree = StandardMerkleTree.of([[h1.address, U(150).toString()], [ethers.ZeroAddress, "0"]], ["address", "uint256"]);
    await verdicts.connect(aggregator).setHunterRoot(epochId, tree.root);
    await expect(verdicts.connect(h1).claim(epochId, U(150), tree.getProof(0)))
      .to.be.revertedWithCustomError(verdicts, "PoolExceeded");
  });

  it("exit: 7-day delay, blocked while flagged", async () => {
    const { usdg, registry, book, verdicts, aggregator, provider } = await deploy();
    await registry.connect(provider).register(MODEL, "endpoint", U(700));
    await expect(registry.connect(provider).withdraw(MODEL)).to.be.revertedWithCustomError(registry, "ExitNotRequested");
    await registry.connect(provider).requestExit(MODEL);
    await expect(registry.connect(provider).withdraw(MODEL)).to.be.revertedWithCustomError(registry, "ExitNotReady");

    const epochId = await openEpoch(book, aggregator);
    await verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ROOT, 300, 3, 900_000, true);
    await increase(7 * DAY + 1);
    await expect(registry.connect(provider).withdraw(MODEL)).to.be.revertedWithCustomError(registry, "UnderReview");

    await verdicts.slash(1); // window long passed
    const before = await usdg.balanceOf(provider);
    await registry.connect(provider).withdraw(MODEL);
    expect((await usdg.balanceOf(provider)) - before).to.equal(U(560));
    expect(await registry.isRegistered(provider, MODEL)).to.equal(false);
  });

  it("a clean later result does not hide an open flag or let the stake leave", async () => {
    const { registry, book, verdicts, aggregator, arbiter, provider } = await deploy();
    await registry.connect(provider).register(MODEL, "endpoint", U(1000));
    await registry.connect(provider).requestExit(MODEL);
    await openEpoch(book, aggregator); await openEpoch(book, aggregator);
    await verdicts.connect(aggregator).postResult(1, provider, MODEL, ROOT, 300, 3, 900_000, true);
    await verdicts.connect(provider).dispute(1, "ipfs://evidence");
    await verdicts.connect(aggregator).postResult(2, provider, MODEL, ROOT, 300, 3, 0, false);
    expect((await registry.badge(provider, MODEL))[0]).to.equal(2n);
    await increase(7 * DAY + 1);
    await expect(registry.connect(provider).withdraw(MODEL)).to.be.revertedWithCustomError(registry, "UnderReview");
    await verdicts.connect(arbiter).resolve(1, false);
    await verdicts.slash(1);
    expect((await registry.badge(provider, MODEL))[1]).to.equal(U(800));
  });

  it("an exit request lapses after two days", async () => {
    const { registry, provider } = await deploy();
    await registry.connect(provider).register(MODEL, "endpoint", U(500));
    await registry.connect(provider).requestExit(MODEL);
    await increase(9 * DAY + 1);
    await expect(registry.connect(provider).withdraw(MODEL)).to.be.revertedWithCustomError(registry, "ExitExpired");
    await registry.connect(provider).requestExit(MODEL);
    await increase(7 * DAY + 1);
    await registry.connect(provider).withdraw(MODEL);
    expect(await registry.isRegistered(provider, MODEL)).to.equal(false);
  });

  it("a dispute the arbiter never answers clears after 14 days", async () => {
    const { registry, book, verdicts, aggregator, provider, stranger } = await deploy();
    await registry.connect(provider).register(MODEL, "endpoint", U(500));
    await openEpoch(book, aggregator);
    await verdicts.connect(aggregator).postResult(1, provider, MODEL, ROOT, 300, 3, 900_000, true);
    await verdicts.connect(provider).dispute(1, "ipfs://evidence");
    await increase(14 * DAY);
    await expect(verdicts.connect(stranger).expireDispute(1)).to.be.revertedWithCustomError(verdicts, "WindowOpen");
    await increase(DAY + 1);
    await verdicts.connect(stranger).expireDispute(1);
    expect((await registry.badge(provider, MODEL))[0]).to.equal(1n);
    await expect(verdicts.slash(1)).to.be.revertedWithCustomError(verdicts, "WrongState");
  });

  it("rejects bad input and wrong callers", async () => {
    const { registry, book, verdicts, aggregator, arbiter, provider, provider2, stranger } = await deploy();
    await expect(registry.connect(provider).register(MODEL, "e", U(499))).to.be.revertedWithCustomError(registry, "StakeTooLow");
    await registry.connect(provider).register(MODEL, "e", U(500));
    await expect(registry.connect(provider).register(MODEL, "e", U(500))).to.be.revertedWithCustomError(registry, "AlreadyRegistered");
    await expect(registry.connect(stranger).slash(provider, MODEL, 2000)).to.be.revertedWithCustomError(registry, "OnlyVerdicts");
    await expect(registry.setVerdicts(stranger)).to.be.revertedWithCustomError(registry, "VerdictsAlreadySet");

    await expect(book.connect(stranger).openEpoch(PROBE_SET, (await now()) + DAY)).to.be.revertedWithCustomError(book, "OnlyAggregator");
    await expect(book.connect(aggregator).openEpoch(PROBE_SET, (await now()) - 1)).to.be.revertedWithCustomError(book, "BadInput");
    await expect(verdicts.connect(aggregator).postResult(9, provider, MODEL, ROOT, 300, 3, 0, false))
      .to.be.revertedWithCustomError(verdicts, "UnknownEpoch");

    const epochId = await openEpoch(book, aggregator);
    await expect(verdicts.connect(stranger).postResult(epochId, provider, MODEL, ROOT, 300, 3, 0, false))
      .to.be.revertedWithCustomError(verdicts, "OnlyAggregator");
    await expect(verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ROOT, 199, 3, 0, true))
      .to.be.revertedWithCustomError(verdicts, "NotEnoughEvidence");
    await expect(verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ROOT, 300, 2, 0, true))
      .to.be.revertedWithCustomError(verdicts, "NotEnoughEvidence");
    await expect(verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ethers.ZeroHash, 300, 3, 0, false))
      .to.be.revertedWithCustomError(verdicts, "BadInput");

    await verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ROOT, 300, 3, 0, true);
    await expect(verdicts.connect(aggregator).postResult(epochId, provider, MODEL, ROOT, 300, 3, 0, true))
      .to.be.revertedWithCustomError(verdicts, "AlreadyPosted");
    await expect(verdicts.connect(provider2).dispute(1, "x")).to.be.revertedWithCustomError(verdicts, "OnlyProvider");
    await expect(verdicts.connect(provider).dispute(1, "")).to.be.revertedWithCustomError(verdicts, "BadInput");
    await expect(verdicts.connect(stranger).resolve(1, true)).to.be.revertedWithCustomError(verdicts, "OnlyArbiter");
    await expect(verdicts.connect(arbiter).resolve(1, true)).to.be.revertedWithCustomError(verdicts, "WrongState");
    await expect(registry.connect(provider).requestExit(MODEL)).to.be.revertedWithCustomError(registry, "UnderReview");
  });
});
