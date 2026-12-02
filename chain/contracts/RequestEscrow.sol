// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IGuideVerifier} from "./IGuideVerifier.sol";

/// @title AYLIX Request escrow (USDC)
/// @notice A traveler pays a verified guide's address to reach out. The money is held, not sent:
///   - the guide must accept within 10 minutes, or the traveler takes a full refund (B7);
///   - once the traveler marks the Request done, it is held 48 hours for disputes (B6);
///   - after that anyone can release it: 80% to the guide, 20% to AYLIX (B2);
///   - a dispute goes to an AYLIX reviewer, who refunds 0%, 50% or 100% (B9).
///   AYLIX takes its fee only on the part that is kept.
/// @dev Both sides are just addresses here. Real identities stay in AYLIX's private KYC records.
contract RequestEscrow is AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant REVIEWER_ROLE = keccak256("REVIEWER_ROLE");
    bytes32 public constant SETTINGS_ROLE = keccak256("SETTINGS_ROLE");

    enum Status { None, Paid, Accepted, Done, Disputed, Closed }

    struct Request {
        address traveler;
        address guide;
        uint128 amount;
        uint64 paidAt;
        uint64 acceptedAt;
        uint64 releaseAt;
        uint16 shareBps; // the guide share at payment time, so later setting changes never touch money already paid
        Status status;
    }

    IERC20 public immutable usdc;
    IGuideVerifier public verifier;
    address public treasury;

    uint128 public price = 7_000_000;        // $7.00 (USDC has 6 decimals)
    uint16 public guideShareBps = 8_000;     // 80%
    uint32 public acceptWindow = 10 minutes;
    uint32 public holdPeriod = 48 hours;
    uint32 public doneTimeout = 24 hours;   // a guide can close a Request the traveler forgot to close

    mapping(bytes32 requestId => Request) public requests;

    event Paid(bytes32 indexed id, address indexed traveler, address indexed guide, uint256 amount);
    event Accepted(bytes32 indexed id);
    event MarkedDone(bytes32 indexed id, uint64 releaseAt);
    event Disputed(bytes32 indexed id);
    event Released(bytes32 indexed id, uint256 toGuide, uint256 toTreasury);
    event Refunded(bytes32 indexed id, uint256 toTraveler);
    event Resolved(bytes32 indexed id, uint16 refundBps, uint256 toTraveler, uint256 toGuide, uint256 toTreasury);
    event SettingsChanged();

    error NotVerifiedGuide();
    error WrongStatus();
    error NotAllowed();
    error TooEarly();
    error TooLate();
    error AlreadyExists();
    error BadRefund();
    error BadSettings();

    constructor(IERC20 _usdc, IGuideVerifier _verifier, address _treasury, address admin) {
        if (address(_usdc) == address(0) || address(_verifier) == address(0) || _treasury == address(0)) revert BadSettings();
        usdc = _usdc;
        verifier = _verifier;
        treasury = _treasury;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(REVIEWER_ROLE, admin);
        _grantRole(SETTINGS_ROLE, admin);
    }

    // ───────────── Traveler ─────────────

    /// @notice Pay to reach a verified guide. `id` is the Request id from the AYLIX app (hashed).
    function pay(bytes32 id, address guide) external whenNotPaused nonReentrant {
        if (requests[id].status != Status.None) revert AlreadyExists();
        if (guide == msg.sender || !verifier.isVerifiedGuide(guide)) revert NotVerifiedGuide();
        uint128 amount = price;
        requests[id] = Request(msg.sender, guide, amount, uint64(block.timestamp), 0, 0, guideShareBps, Status.Paid);
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        emit Paid(id, msg.sender, guide, amount);
    }

    /// @notice No accept within the window: the traveler takes everything back.
    function cancelUnaccepted(bytes32 id) external nonReentrant {
        Request storage r = requests[id];
        if (r.status != Status.Paid) revert WrongStatus();
        if (msg.sender != r.traveler) revert NotAllowed();
        if (block.timestamp < r.paidAt + acceptWindow) revert TooEarly();
        r.status = Status.Closed;
        usdc.safeTransfer(r.traveler, r.amount);
        emit Refunded(id, r.amount);
    }

    /// @notice The help happened. Starts the 48-hour dispute window.
    ///         The traveler can do this any time; the guide only 24 hours after accepting, if the traveler forgot.
    function markDone(bytes32 id) external {
        Request storage r = requests[id];
        if (r.status != Status.Accepted) revert WrongStatus();
        if (msg.sender == r.guide) {
            if (block.timestamp < r.acceptedAt + doneTimeout) revert TooEarly();
        } else if (msg.sender != r.traveler) {
            revert NotAllowed();
        }
        r.status = Status.Done;
        r.releaseAt = uint64(block.timestamp) + holdPeriod;
        emit MarkedDone(id, r.releaseAt);
    }

    /// @notice "Not solved": before release, the traveler sends it to an AYLIX reviewer.
    function dispute(bytes32 id) external {
        Request storage r = requests[id];
        if (msg.sender != r.traveler) revert NotAllowed();
        if (r.status == Status.Done) {
            if (block.timestamp >= r.releaseAt) revert TooLate();
        } else if (r.status != Status.Accepted) {
            revert WrongStatus();
        }
        r.status = Status.Disputed;
        emit Disputed(id);
    }

    // ───────────── Guide ─────────────

    /// @notice The guide takes the Request within the accept window, while still verified.
    function accept(bytes32 id) external whenNotPaused {
        Request storage r = requests[id];
        if (r.status != Status.Paid) revert WrongStatus();
        if (msg.sender != r.guide) revert NotAllowed();
        if (block.timestamp >= r.paidAt + acceptWindow) revert TooLate();
        if (!verifier.isVerifiedGuide(msg.sender)) revert NotVerifiedGuide();
        r.status = Status.Accepted;
        r.acceptedAt = uint64(block.timestamp);
        emit Accepted(id);
    }

    /// @notice A guide who can't help hands the money straight back.
    function decline(bytes32 id) external nonReentrant {
        Request storage r = requests[id];
        if (r.status != Status.Paid && r.status != Status.Accepted) revert WrongStatus();
        if (msg.sender != r.guide) revert NotAllowed();
        r.status = Status.Closed;
        usdc.safeTransfer(r.traveler, r.amount);
        emit Refunded(id, r.amount);
    }

    // ───────────── Anyone ─────────────

    /// @notice After the 48-hour hold with no dispute, anyone can pay out (a keeper, the guide, AYLIX).
    function release(bytes32 id) external nonReentrant {
        Request storage r = requests[id];
        if (r.status != Status.Done) revert WrongStatus();
        if (block.timestamp < r.releaseAt) revert TooEarly();
        r.status = Status.Closed;
        (uint256 g, uint256 t) = _split(r.amount, r.shareBps);
        usdc.safeTransfer(r.guide, g);
        usdc.safeTransfer(treasury, t);
        emit Released(id, g, t);
    }

    // ───────────── AYLIX reviewer ─────────────

    /// @notice Decide a dispute: refund 0%, 50% or 100%; the kept part is split 80/20.
    function resolve(bytes32 id, uint16 refundBps) external onlyRole(REVIEWER_ROLE) nonReentrant {
        if (refundBps != 0 && refundBps != 5_000 && refundBps != 10_000) revert BadRefund();
        Request storage r = requests[id];
        if (r.status != Status.Disputed) revert WrongStatus();
        r.status = Status.Closed;
        uint256 refund = (uint256(r.amount) * refundBps) / 10_000;
        (uint256 g, uint256 t) = _split(r.amount - refund, r.shareBps);
        if (refund > 0) usdc.safeTransfer(r.traveler, refund);
        if (g > 0) usdc.safeTransfer(r.guide, g);
        if (t > 0) usdc.safeTransfer(treasury, t);
        emit Resolved(id, refundBps, refund, g, t);
    }

    // ───────────── Settings (admin) ─────────────

    /// @notice Price and split changes apply to new payments only.
    function setSettings(uint128 _price, uint16 _guideShareBps, uint32 _acceptWindow, uint32 _holdPeriod)
        external
        onlyRole(SETTINGS_ROLE)
    {
        if (_price == 0 || _guideShareBps > 10_000 || _acceptWindow < 1 minutes || _holdPeriod < 1 hours) revert BadSettings();
        price = _price;
        guideShareBps = _guideShareBps;
        acceptWindow = _acceptWindow;
        holdPeriod = _holdPeriod;
        emit SettingsChanged();
    }

    function setVerifier(IGuideVerifier v) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (address(v) == address(0)) revert BadSettings();
        verifier = v;
        emit SettingsChanged();
    }

    function setTreasury(address t) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (t == address(0)) revert BadSettings();
        treasury = t;
        emit SettingsChanged();
    }

    /// @notice Stops new payments and accepts. Refunds, disputes and releases keep working, so money never gets stuck.
    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) { _pause(); }
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) { _unpause(); }

    function _split(uint256 amount, uint16 shareBps) private pure returns (uint256 toGuide, uint256 toTreasury) {
        toGuide = (amount * shareBps) / 10_000;
        toTreasury = amount - toGuide;
    }
}
