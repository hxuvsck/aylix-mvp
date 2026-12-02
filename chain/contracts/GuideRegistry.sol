// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IGuideVerifier} from "./IGuideVerifier.sol";

/// @title AYLIX verified-guide credentials (v1)
/// @notice A guide is pseudonymous on-chain: only their wallet address and a hash are stored.
///         AYLIX checks identity off-chain (Didit KYC), then its issuer key signs a credential for the
///         guide's wallet. Anyone can submit that signature; the registry records who is verified and until when.
/// @dev `profileHash` commits to the guide's public profile (city, languages, rating level) plus a secret salt
///      kept by AYLIX, so the chain never holds a name, document or readable city. Replaced later by a
///      Privado ID zero-knowledge proof behind the same IGuideVerifier interface.
contract GuideRegistry is IGuideVerifier, AccessControl, EIP712 {
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");

    bytes32 private constant CREDENTIAL_TYPEHASH =
        keccak256("GuideCredential(address guide,bytes32 profileHash,uint64 expiresAt,uint256 nonce)");

    struct Credential {
        bytes32 profileHash;
        uint64 expiresAt;
        bool revoked;
    }

    mapping(address guide => Credential) public credentials;
    mapping(address guide => uint256) public nonces;

    event CredentialIssued(address indexed guide, bytes32 profileHash, uint64 expiresAt, address issuer);
    event CredentialRevoked(address indexed guide, address by);

    error BadSignature();
    error Expired();

    constructor(address admin, address issuer) EIP712("AYLIX GuideRegistry", "1") {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ISSUER_ROLE, issuer);
    }

    /// @notice Record a credential signed by an AYLIX issuer. The guide (or AYLIX) can send this transaction.
    function submitCredential(address guide, bytes32 profileHash, uint64 expiresAt, bytes calldata signature) external {
        if (expiresAt <= block.timestamp) revert Expired();
        uint256 nonce = nonces[guide];
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(CREDENTIAL_TYPEHASH, guide, profileHash, expiresAt, nonce)));
        address signer = ECDSA.recover(digest, signature);
        if (!hasRole(ISSUER_ROLE, signer)) revert BadSignature();
        nonces[guide] = nonce + 1; // each signature works once
        credentials[guide] = Credential(profileHash, expiresAt, false);
        emit CredentialIssued(guide, profileHash, expiresAt, signer);
    }

    /// @notice Take a guide's verification away at once (misconduct, failed face check, left AYLIX).
    function revoke(address guide) external onlyRole(ISSUER_ROLE) {
        credentials[guide].revoked = true;
        emit CredentialRevoked(guide, msg.sender);
    }

    function isVerifiedGuide(address guide) external view returns (bool) {
        Credential memory c = credentials[guide];
        return !c.revoked && c.expiresAt > block.timestamp;
    }

    /// @notice The EIP-712 domain separator, for the issuer service that signs credentials.
    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }
}
