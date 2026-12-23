// Deploy Verisa to Robinhood Chain.
// The deployer key is created by the user in their own terminal and passed as an env var.
// Never commit it, never paste it into chat.
//
//   DEPLOYER_KEY=... AGGREGATOR=0x... ARBITER=0x... TREASURY=0x... \
//     npx hardhat run scripts/deploy.js --network robinhood
//
const { ethers, network } = require("hardhat");

const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168"; // 6 decimals
const MIN_STAKE = ethers.parseUnits("500", 6);

async function main() {
  const [deployer] = await ethers.getSigners();
  const { AGGREGATOR, ARBITER, TREASURY } = process.env;
  for (const [k, v] of Object.entries({ AGGREGATOR, ARBITER, TREASURY })) {
    if (!v || !ethers.isAddress(v)) throw new Error(`${k} must be a valid address`);
  }
  const owner = deployer.address;
  console.log(`network ${network.name} · deployer ${owner}`);

  const deployBlock = await ethers.provider.getBlockNumber();
  const registry = await (await ethers.getContractFactory("ProviderRegistry")).deploy(USDG, MIN_STAKE, owner);
  await registry.waitForDeployment();
  const book = await (await ethers.getContractFactory("EpochBook")).deploy(owner, AGGREGATOR);
  await book.waitForDeployment();
  const verdicts = await (await ethers.getContractFactory("Verdicts")).deploy(
    USDG, await registry.getAddress(), await book.getAddress(), owner, AGGREGATOR, ARBITER, TREASURY
  );
  await verdicts.waitForDeployment();
  await (await registry.setVerdicts(await verdicts.getAddress())).wait();

  const out = {
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    usdg: USDG,
    providerRegistry: await registry.getAddress(),
    epochBook: await book.getAddress(),
    verdicts: await verdicts.getAddress(),
    aggregator: AGGREGATOR,
    arbiter: ARBITER,
    treasury: TREASURY,
    deployBlock,
    minStake: MIN_STAKE.toString(),
  };
  console.log(JSON.stringify(out, null, 2));
  require("fs").writeFileSync(`deploy-${out.chainId}.json`, JSON.stringify(out, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
