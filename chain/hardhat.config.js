require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");
// Contracts are compiled by scripts/build.js (solc from npm); Hardhat only runs the local test chain.
module.exports = { networks: { hardhat: { hardfork: "cancun" } }, mocha: { timeout: 60000 } };
