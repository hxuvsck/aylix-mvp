// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Answers one question: is this address a verified AYLIX guide right now?
/// @dev The escrow only depends on this interface, so the proof layer can change without touching it:
///      v1 = AYLIX-signed credential (GuideRegistry), v2 = Privado ID / Billions zero-knowledge proof.
interface IGuideVerifier {
    function isVerifiedGuide(address guide) external view returns (bool);
}
