const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const fs = require("fs");
const path = require("path");

const art = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "out", n + ".json"), "utf8"));
const deploy = async (name, signer, ...args) => {
  const a = art(name);
  const c = await new ethers.ContractFactory(a.abi, a.bytecode, signer).deploy(...args);
  await c.waitForDeployment();
  return c;
};
const wait = async (s) => { await network.provider.send("evm_increaseTime", [s]); await network.provider.send("evm_mine"); };
const now = async () => (await ethers.provider.getBlock("latest")).timestamp;
const id = (s) => ethers.id(s);
const $ = (n) => BigInt(Math.round(n * 1e6));

describe("AYLIX GuideRegistry + RequestEscrow", () => {
  let admin, issuer, treasury, traveler, guide, stranger, usdc, reg, esc;

  // AYLIX's issuer service signs a credential for a guide's wallet after Didit KYC.
  async function credential(signer, guideAddr, days = 30) {
    const expiresAt = (await now()) + days * 86400;
    const profileHash = ethers.id("tokyo|en,ja|level2|salt-kept-by-aylix");
    const nonce = await reg.nonces(guideAddr);
    const { chainId } = await ethers.provider.getNetwork();
    const sig = await signer.signTypedData(
      { name: "AYLIX GuideRegistry", version: "1", chainId, verifyingContract: await reg.getAddress() },
      { GuideCredential: [
        { name: "guide", type: "address" }, { name: "profileHash", type: "bytes32" },
        { name: "expiresAt", type: "uint64" }, { name: "nonce", type: "uint256" } ] },
      { guide: guideAddr, profileHash, expiresAt, nonce },
    );
    return { profileHash, expiresAt, sig };
  }
  async function verify(g = guide) {
    const c = await credential(issuer, g.address);
    await reg.connect(g).submitCredential(g.address, c.profileHash, c.expiresAt, c.sig);
  }
  async function paid(name = "REQ-1") {
    await usdc.connect(traveler).approve(await esc.getAddress(), $(7));
    await esc.connect(traveler).pay(id(name), guide.address);
    return id(name);
  }

  beforeEach(async () => {
    [admin, issuer, treasury, traveler, guide, stranger] = await ethers.getSigners();
    usdc = await deploy("MockUSDC", admin);
    reg = await deploy("GuideRegistry", admin, admin.address, issuer.address);
    esc = await deploy("RequestEscrow", admin, await usdc.getAddress(), await reg.getAddress(), treasury.address, admin.address);
    await usdc.mint(traveler.address, $(100));
  });

  describe("verified-guide credential", () => {
    it("stores only an address and a hash, and verifies the guide", async () => {
      expect(await reg.isVerifiedGuide(guide.address)).to.equal(false);
      await verify();
      expect(await reg.isVerifiedGuide(guide.address)).to.equal(true);
      const c = await reg.credentials(guide.address);
      expect(c.profileHash).to.equal(ethers.id("tokyo|en,ja|level2|salt-kept-by-aylix"));
    });
    it("rejects a credential not signed by an AYLIX issuer", async () => {
      const c = await credential(stranger, guide.address);
      await expect(reg.submitCredential(guide.address, c.profileHash, c.expiresAt, c.sig)).to.be.revertedWithCustomError(reg, "BadSignature");
    });
    it("can't reuse a signature or use it for another wallet", async () => {
      const c = await credential(issuer, guide.address);
      await reg.submitCredential(guide.address, c.profileHash, c.expiresAt, c.sig);
      await expect(reg.submitCredential(guide.address, c.profileHash, c.expiresAt, c.sig)).to.be.revertedWithCustomError(reg, "BadSignature");
      await expect(reg.submitCredential(stranger.address, c.profileHash, c.expiresAt, c.sig)).to.be.revertedWithCustomError(reg, "BadSignature");
    });
    it("expires, and can be revoked at once", async () => {
      await verify();
      await reg.connect(issuer).revoke(guide.address);
      expect(await reg.isVerifiedGuide(guide.address)).to.equal(false);
      await verify();
      expect(await reg.isVerifiedGuide(guide.address)).to.equal(true);
      await wait(31 * 86400);
      expect(await reg.isVerifiedGuide(guide.address)).to.equal(false);
    });
    it("only issuers can revoke", async () => {
      await verify();
      await expect(reg.connect(stranger).revoke(guide.address)).to.be.revertedWithCustomError(reg, "AccessControlUnauthorizedAccount");
    });
  });

  describe("paying to reach a guide", () => {
    it("refuses an unverified guide", async () => {
      await usdc.connect(traveler).approve(await esc.getAddress(), $(7));
      await expect(esc.connect(traveler).pay(id("X"), guide.address)).to.be.revertedWithCustomError(esc, "NotVerifiedGuide");
    });
    it("holds $7, then pays $5.60 / $1.40 after the 48-hour window", async () => {
      await verify();
      const r = await paid();
      expect(await usdc.balanceOf(await esc.getAddress())).to.equal($(7));
      await esc.connect(guide).accept(r);
      await esc.connect(traveler).markDone(r);
      await expect(esc.release(r)).to.be.revertedWithCustomError(esc, "TooEarly");
      await wait(48 * 3600);
      await esc.connect(stranger).release(r);
      expect(await usdc.balanceOf(guide.address)).to.equal($(5.6));
      expect(await usdc.balanceOf(treasury.address)).to.equal($(1.4));
      expect(await usdc.balanceOf(await esc.getAddress())).to.equal(0n);
      await expect(esc.release(r)).to.be.revertedWithCustomError(esc, "WrongStatus");
    });
    it("full refund if no accept within 10 minutes, and the guide can't accept late", async () => {
      await verify();
      const r = await paid();
      await expect(esc.connect(traveler).cancelUnaccepted(r)).to.be.revertedWithCustomError(esc, "TooEarly");
      await wait(10 * 60);
      await expect(esc.connect(guide).accept(r)).to.be.revertedWithCustomError(esc, "TooLate");
      await esc.connect(traveler).cancelUnaccepted(r);
      expect(await usdc.balanceOf(traveler.address)).to.equal($(100));
    });
    it("a guide whose credential was revoked can't accept", async () => {
      await verify();
      const r = await paid();
      await reg.connect(issuer).revoke(guide.address);
      await expect(esc.connect(guide).accept(r)).to.be.revertedWithCustomError(esc, "NotVerifiedGuide");
    });
    it("a guide can decline and the traveler gets everything back", async () => {
      await verify();
      const r = await paid();
      await esc.connect(guide).decline(r);
      expect(await usdc.balanceOf(traveler.address)).to.equal($(100));
    });
    it("the guide can close a forgotten Request after 24 hours; the traveler still has 48 hours to dispute", async () => {
      await verify();
      const r = await paid();
      await esc.connect(guide).accept(r);
      await expect(esc.connect(guide).markDone(r)).to.be.revertedWithCustomError(esc, "TooEarly");
      await wait(24 * 3600);
      await esc.connect(guide).markDone(r);
      await esc.connect(traveler).dispute(r);
      expect((await esc.requests(r)).status).to.equal(4n); // Disputed
    });
    it("only the traveler or guide can act, and ids can't be reused", async () => {
      await verify();
      const r = await paid();
      await expect(esc.connect(stranger).accept(r)).to.be.revertedWithCustomError(esc, "NotAllowed");
      await expect(esc.connect(stranger).markDone(r)).to.be.revertedWithCustomError(esc, "WrongStatus");
      await usdc.connect(traveler).approve(await esc.getAddress(), $(7));
      await expect(esc.connect(traveler).pay(r, guide.address)).to.be.revertedWithCustomError(esc, "AlreadyExists");
    });
  });

  describe("disputes", () => {
    async function disputed() {
      await verify();
      const r = await paid();
      await esc.connect(guide).accept(r);
      await esc.connect(traveler).markDone(r);
      await esc.connect(traveler).dispute(r);
      return r;
    }
    it("50% refund: $3.50 back, the kept $3.50 split 80/20", async () => {
      const r = await disputed();
      await esc.connect(admin).resolve(r, 5000);
      expect(await usdc.balanceOf(traveler.address)).to.equal($(96.5));
      expect(await usdc.balanceOf(guide.address)).to.equal($(2.8));
      expect(await usdc.balanceOf(treasury.address)).to.equal($(0.7));
    });
    it("100% refund: AYLIX takes no fee", async () => {
      const r = await disputed();
      await esc.connect(admin).resolve(r, 10000);
      expect(await usdc.balanceOf(traveler.address)).to.equal($(100));
      expect(await usdc.balanceOf(treasury.address)).to.equal(0n);
    });
    it("a disputed Request can't be released, only reviewers resolve, only 0/50/100%", async () => {
      const r = await disputed();
      await wait(48 * 3600);
      await expect(esc.release(r)).to.be.revertedWithCustomError(esc, "WrongStatus");
      await expect(esc.connect(stranger).resolve(r, 0)).to.be.revertedWithCustomError(esc, "AccessControlUnauthorizedAccount");
      await expect(esc.connect(admin).resolve(r, 2500)).to.be.revertedWithCustomError(esc, "BadRefund");
    });
    it("no dispute after the 48-hour window", async () => {
      await verify();
      const r = await paid();
      await esc.connect(guide).accept(r);
      await esc.connect(traveler).markDone(r);
      await wait(48 * 3600);
      await expect(esc.connect(traveler).dispute(r)).to.be.revertedWithCustomError(esc, "TooLate");
    });
  });

  describe("admin safety", () => {
    it("pause stops new payments but refunds still work", async () => {
      await verify();
      const r = await paid();
      await esc.connect(admin).pause();
      await usdc.connect(traveler).approve(await esc.getAddress(), $(7));
      await expect(esc.connect(traveler).pay(id("REQ-2"), guide.address)).to.be.revertedWithCustomError(esc, "EnforcedPause");
      await wait(10 * 60);
      await esc.connect(traveler).cancelUnaccepted(r);
      expect(await usdc.balanceOf(traveler.address)).to.equal($(100));
    });
    it("a split change never touches money already paid", async () => {
      await verify();
      const r = await paid();
      await esc.connect(admin).setSettings($(7), 5000, 600, 172800);
      await esc.connect(guide).accept(r);
      await esc.connect(traveler).markDone(r);
      await wait(48 * 3600);
      await esc.release(r);
      expect(await usdc.balanceOf(guide.address)).to.equal($(5.6));
    });
    it("only admins change settings, and bad values are refused", async () => {
      await expect(esc.connect(stranger).setSettings($(9), 8000, 600, 172800)).to.be.revertedWithCustomError(esc, "AccessControlUnauthorizedAccount");
      await expect(esc.connect(admin).setSettings($(9), 10001, 600, 172800)).to.be.revertedWithCustomError(esc, "BadSettings");
      await esc.connect(admin).setSettings($(9), 8000, 600, 172800);
      expect(await esc.price()).to.equal($(9));
    });
  });
});
