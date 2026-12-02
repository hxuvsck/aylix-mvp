// Signs a verified-guide credential, the way AYLIX's server will after a guide passes Didit KYC.
// Usage: ISSUER_KEY=0x... node scripts/sign-credential.js <registry> <chainId> <guideWallet> <nonce> "<city|languages|level>" [days]
// The salt keeps the profile unreadable on-chain; AYLIX stores it privately next to the KYC record.
const { ethers } = require("ethers");

async function main() {
  const [registry, chainId, guide, nonce, profile, days = "30"] = process.argv.slice(2);
  if (!process.env.ISSUER_KEY || !registry || !guide || !profile) throw new Error("see usage at the top of this file");
  const salt = ethers.hexlify(ethers.randomBytes(16));
  const profileHash = ethers.id(`${profile}|${salt}`);
  const expiresAt = Math.floor(Date.now() / 1000) + Number(days) * 86400;
  const signer = new ethers.Wallet(process.env.ISSUER_KEY);
  const signature = await signer.signTypedData(
    { name: "AYLIX GuideRegistry", version: "1", chainId: Number(chainId), verifyingContract: registry },
    { GuideCredential: [
      { name: "guide", type: "address" }, { name: "profileHash", type: "bytes32" },
      { name: "expiresAt", type: "uint64" }, { name: "nonce", type: "uint256" } ] },
    { guide, profileHash, expiresAt, nonce: BigInt(nonce) },
  );
  console.log(JSON.stringify({ guide, profileHash, expiresAt, signature, salt }, null, 2));
}
main().catch((e) => { console.error(e.message); process.exit(1); });
