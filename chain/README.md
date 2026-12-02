# AYLIX on-chain: verified guides + Request escrow

Decision H15. Guides are **pseudonymous on-chain but provably verified**; travelers pay a verified guide's
address $7 in USDC, held by the escrow.

| Contract | What it does |
|---|---|
| `IGuideVerifier` | One question: is this address a verified AYLIX guide right now? The escrow only knows this interface. |
| `GuideRegistry` | v1 verifier. After Didit KYC, AYLIX's issuer key signs a credential for the guide's wallet (EIP-712). Stores only the address, a salted profile hash and an expiry. Issuers can revoke at once. |
| `RequestEscrow` | Traveler pays $7 USDC → guide accepts within 10 min or full refund → done → 48 h dispute window → anyone releases 80% guide / 20% AYLIX. Disputes: reviewer refunds 0 / 50 / 100%, fee only on the kept part. Guide can close a forgotten Request after 24 h. Split and price are locked per Request. Pause stops new payments; refunds and releases still work. |

**Next (v2):** a `PrivadoGuideVerifier` implementing `IGuideVerifier` that checks a Privado ID / Billions
zero-knowledge proof ("holds an AYLIX verified-guide credential") instead of a stored signature, then
`setVerifier()` on the escrow. Nothing else changes.

## Test

```
npm install
npm test        # compiles with solc 0.8.28 from npm, runs 19 tests on a local chain
```

## Deploy to ZKsync Sepolia (not done yet)

1. Compile for ZKsync with `zksolc` (foundry-zksync or `@matterlabs/hardhat-zksync`). It couldn't be
   downloaded in the build environment, so this step still needs running on a normal machine.
2. Deploy `GuideRegistry(admin, issuer)`, then `RequestEscrow(USDC, registry, treasury, admin)`, using
   ZKsync Sepolia's test USDC.
3. Admin should be a multisig, the issuer key lives only on AYLIX's server, and the treasury is AYLIX's wallet.
4. An independent audit before mainnet (decision E6).
