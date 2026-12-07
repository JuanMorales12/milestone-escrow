// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title MilestoneEscrow
/// @author Juan Morales
/// @notice Milestone-based escrow for ERC-20 payments (designed for USDC).
///         A client locks the full budget up front; the funds are released milestone by milestone
///         as the client approves the freelancer's deliveries. A single contract manages many
///         escrows addressed by id, which keeps indexing simple (one address, one event stream).
/// @dev Design summary (see contracts/README.md for the full write-up):
///      - Milestones can be submitted and approved in ANY order (by index), not sequentially.
///      - `refund` is only available after the deadline and only for milestones that are still
///        `Pending` or `Submitted`. Disputed milestones stay frozen until the arbiter resolves them.
///      - Disputes can only be opened before the deadline, so a client cannot race a freelancer
///        by waiting for the deadline and refunding delivered work without a chance to contest.
///      - Accounting is internal (`totalLocked`), never based on `balanceOf`, so unsolicited token
///        transfers to this contract cannot corrupt the books. Such tokens are not recoverable.
///      - Not compatible with fee-on-transfer or rebasing tokens (deposits are verified).
contract MilestoneEscrow is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /*//////////////////////////////////////////////////////////////
                                TYPES
    //////////////////////////////////////////////////////////////*/

    /// @notice Lifecycle of a single milestone.
    /// @dev Terminal states: Approved, Resolved, Refunded. Only Pending/Submitted/Disputed hold funds.
    enum Status {
        Pending, // funded, waiting for delivery
        Submitted, // freelancer marked it delivered, waiting for client approval
        Approved, // client released the full amount to the freelancer
        Disputed, // frozen until the arbiter resolves it
        Resolved, // arbiter split the amount between freelancer and client
        Refunded // client reclaimed it after the deadline
    }

    /// @notice A single payment milestone.
    struct Milestone {
        uint128 amount;
        Status status;
    }

    /// @notice An escrow agreement between a client and a freelancer.
    struct Escrow {
        address client;
        uint64 deadline;
        uint8 milestoneCount;
        address freelancer;
        address arbiter;
        address token;
        uint256 locked; // funds still held for this escrow (Pending + Submitted + Disputed)
        string metadataURI; // pointer to the agreement / scope (IPFS, https, ...)
    }

    /*//////////////////////////////////////////////////////////////
                               CONSTANTS
    //////////////////////////////////////////////////////////////*/

    /// @notice Maximum number of milestones per escrow (bounds loops in `refund`).
    uint256 public constant MAX_MILESTONES = 20;

    /// @notice Denominator for basis-point splits (10_000 = 100%).
    uint16 public constant BPS_DENOMINATOR = 10_000;

    /*//////////////////////////////////////////////////////////////
                                STORAGE
    //////////////////////////////////////////////////////////////*/

    /// @notice Id of the last created escrow (ids start at 1; 0 is never valid).
    uint256 public escrowCount;

    /// @notice Sum of funds still held by this contract, per token. Always equals the sum of
    ///         `Escrow.locked` over all escrows that use the token.
    mapping(address token => uint256 amount) public totalLocked;

    mapping(uint256 escrowId => Escrow) private _escrows;
    mapping(uint256 escrowId => mapping(uint256 index => Milestone)) private _milestones;

    /*//////////////////////////////////////////////////////////////
                                EVENTS
    //////////////////////////////////////////////////////////////*/

    /// @notice Emitted when a client creates and funds an escrow.
    event EscrowCreated(
        uint256 indexed escrowId,
        address indexed client,
        address indexed freelancer,
        address arbiter,
        address token,
        uint256 totalAmount,
        uint64 deadline,
        uint256[] milestoneAmounts,
        string metadataURI
    );

    /// @notice Emitted when the freelancer marks a milestone as delivered.
    event MilestoneSubmitted(
        uint256 indexed escrowId,
        uint256 indexed index,
        address indexed freelancer,
        string deliveryURI
    );

    /// @notice Emitted when the client approves a milestone and its funds are paid out.
    event MilestoneApproved(
        uint256 indexed escrowId, uint256 indexed index, address indexed freelancer, uint256 amount
    );

    /// @notice Emitted when a party opens a dispute and freezes a milestone.
    event DisputeOpened(
        uint256 indexed escrowId, uint256 indexed index, address indexed openedBy, address arbiter
    );

    /// @notice Emitted when the arbiter resolves a dispute.
    event DisputeResolved(
        uint256 indexed escrowId,
        uint256 indexed index,
        address indexed arbiter,
        uint16 freelancerBps,
        uint256 freelancerAmount,
        uint256 clientAmount
    );

    /// @notice Emitted for every milestone returned to the client by `refund`.
    event MilestoneRefunded(uint256 indexed escrowId, uint256 indexed index, uint256 amount);

    /// @notice Emitted once per `refund` call with the total returned to the client.
    event EscrowRefunded(uint256 indexed escrowId, address indexed client, uint256 totalRefunded);

    /*//////////////////////////////////////////////////////////////
                                ERRORS
    //////////////////////////////////////////////////////////////*/

    error ZeroAddress();
    error SameParty();
    error NoMilestones();
    error TooManyMilestones(uint256 count, uint256 max);
    error ZeroAmount(uint256 index);
    error AmountTooLarge(uint256 index);
    error DeadlineNotInFuture(uint64 deadline);
    error EscrowNotFound(uint256 escrowId);
    error MilestoneNotFound(uint256 escrowId, uint256 index);
    error NotClient(address caller);
    error NotFreelancer(address caller);
    error NotArbiter(address caller);
    error NotParty(address caller);
    error InvalidStatus(Status current);
    error DeadlinePassed(uint64 deadline);
    error DeadlineNotPassed(uint64 deadline);
    error InvalidBps(uint16 bps);
    error NothingToRefund();
    error TransferAmountMismatch(uint256 expected, uint256 received);

    /*//////////////////////////////////////////////////////////////
                              MODIFIERS
    //////////////////////////////////////////////////////////////*/

    modifier escrowExists(uint256 escrowId) {
        if (escrowId == 0 || escrowId > escrowCount) revert EscrowNotFound(escrowId);
        _;
    }

    /*//////////////////////////////////////////////////////////////
                           EXTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice Create an escrow and deposit the full budget.
    /// @dev The caller (client) must have approved at least the sum of `milestoneAmounts` to this
    ///      contract beforehand. The arbiter must be a third party (different from both parties).
    /// @param freelancer Address that gets paid when milestones are approved.
    /// @param arbiter Neutral third party that can resolve disputes.
    /// @param token ERC-20 used for payment (e.g. USDC, 6 decimals).
    /// @param milestoneAmounts Amount of each milestone in token units (all > 0).
    /// @param deadline Unix timestamp after which unreleased funds can be refunded (must be future).
    /// @param metadataURI Pointer to the agreement / scope of work.
    /// @return escrowId Id of the new escrow.
    function createEscrow(
        address freelancer,
        address arbiter,
        address token,
        uint256[] calldata milestoneAmounts,
        uint64 deadline,
        string calldata metadataURI
    ) external nonReentrant returns (uint256 escrowId) {
        if (freelancer == address(0) || arbiter == address(0) || token == address(0)) {
            revert ZeroAddress();
        }
        if (freelancer == msg.sender || arbiter == msg.sender || arbiter == freelancer) {
            revert SameParty();
        }
        uint256 count = milestoneAmounts.length;
        if (count == 0) revert NoMilestones();
        if (count > MAX_MILESTONES) revert TooManyMilestones(count, MAX_MILESTONES);
        if (deadline <= block.timestamp) revert DeadlineNotInFuture(deadline);

        // Effects
        escrowId = ++escrowCount;
        Escrow storage e = _escrows[escrowId];
        e.client = msg.sender;
        e.deadline = deadline;
        e.milestoneCount = uint8(count);
        e.freelancer = freelancer;
        e.arbiter = arbiter;
        e.token = token;
        e.metadataURI = metadataURI;

        uint256 total;
        for (uint256 i; i < count; ++i) {
            uint256 amount = milestoneAmounts[i];
            if (amount == 0) revert ZeroAmount(i);
            if (amount > type(uint128).max) revert AmountTooLarge(i);
            _milestones[escrowId][i] = Milestone({amount: uint128(amount), status: Status.Pending});
            total += amount;
        }
        e.locked = total;
        totalLocked[token] += total;

        // Interactions: pull funds and verify the exact amount arrived (rejects fee-on-transfer).
        uint256 balanceBefore = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), total);
        uint256 received = IERC20(token).balanceOf(address(this)) - balanceBefore;
        if (received != total) revert TransferAmountMismatch(total, received);

        _emitCreated(escrowId, e, total, milestoneAmounts);
    }

    /// @notice Freelancer marks a milestone as delivered.
    /// @dev Only possible while the milestone is `Pending` and before the deadline.
    /// @param escrowId Escrow id.
    /// @param index Milestone index (0-based).
    /// @param deliveryURI Pointer to the delivery notes / evidence (reviewed by the client).
    function submitMilestone(uint256 escrowId, uint256 index, string calldata deliveryURI)
        external
        escrowExists(escrowId)
    {
        Escrow storage e = _escrows[escrowId];
        if (msg.sender != e.freelancer) revert NotFreelancer(msg.sender);
        if (block.timestamp > e.deadline) revert DeadlinePassed(e.deadline);
        Milestone storage m = _getMilestone(e, escrowId, index);
        if (m.status != Status.Pending) revert InvalidStatus(m.status);

        m.status = Status.Submitted;
        emit MilestoneSubmitted(escrowId, index, msg.sender, deliveryURI);
    }

    /// @notice Client approves a submitted milestone and releases its funds to the freelancer.
    /// @dev Milestones may be approved in any order. Approving after the deadline is allowed as
    ///      long as the milestone has not been refunded (the client can always pay late).
    /// @param escrowId Escrow id.
    /// @param index Milestone index (0-based).
    function approveMilestone(uint256 escrowId, uint256 index)
        external
        nonReentrant
        escrowExists(escrowId)
    {
        Escrow storage e = _escrows[escrowId];
        if (msg.sender != e.client) revert NotClient(msg.sender);
        Milestone storage m = _getMilestone(e, escrowId, index);
        if (m.status != Status.Submitted) revert InvalidStatus(m.status);

        uint256 amount = m.amount;
        m.status = Status.Approved;
        _release(e, amount);

        IERC20(e.token).safeTransfer(e.freelancer, amount);
        emit MilestoneApproved(escrowId, index, e.freelancer, amount);
    }

    /// @notice Client or freelancer freezes a milestone and escalates it to the arbiter.
    /// @dev Allowed while the milestone is `Pending` or `Submitted`, and only until the deadline.
    /// @param escrowId Escrow id.
    /// @param index Milestone index (0-based).
    function openDispute(uint256 escrowId, uint256 index) external escrowExists(escrowId) {
        Escrow storage e = _escrows[escrowId];
        if (msg.sender != e.client && msg.sender != e.freelancer) revert NotParty(msg.sender);
        if (block.timestamp > e.deadline) revert DeadlinePassed(e.deadline);
        Milestone storage m = _getMilestone(e, escrowId, index);
        if (m.status != Status.Pending && m.status != Status.Submitted) {
            revert InvalidStatus(m.status);
        }

        m.status = Status.Disputed;
        emit DisputeOpened(escrowId, index, msg.sender, e.arbiter);
    }

    /// @notice Arbiter resolves a disputed milestone by splitting its amount.
    /// @dev `freelancerBps` = 0 sends everything to the client, 10_000 everything to the freelancer.
    ///      Rounding dust goes to the client (freelancer share is rounded down). Zero-value transfers
    ///      are skipped, so a blacklisted counterparty cannot block a 0% / 100% resolution.
    /// @param escrowId Escrow id.
    /// @param index Milestone index (0-based).
    /// @param freelancerBps Share for the freelancer in basis points (0 to 10_000).
    function resolveDispute(uint256 escrowId, uint256 index, uint16 freelancerBps)
        external
        nonReentrant
        escrowExists(escrowId)
    {
        Escrow storage e = _escrows[escrowId];
        if (msg.sender != e.arbiter) revert NotArbiter(msg.sender);
        if (freelancerBps > BPS_DENOMINATOR) revert InvalidBps(freelancerBps);
        Milestone storage m = _getMilestone(e, escrowId, index);
        if (m.status != Status.Disputed) revert InvalidStatus(m.status);

        uint256 amount = m.amount;
        uint256 freelancerAmount = (amount * freelancerBps) / BPS_DENOMINATOR;
        uint256 clientAmount = amount - freelancerAmount;

        m.status = Status.Resolved;
        _release(e, amount);

        IERC20 token = IERC20(e.token);
        if (freelancerAmount != 0) token.safeTransfer(e.freelancer, freelancerAmount);
        if (clientAmount != 0) token.safeTransfer(e.client, clientAmount);

        emit DisputeResolved(
            escrowId, index, msg.sender, freelancerBps, freelancerAmount, clientAmount
        );
    }

    /// @notice After the deadline, client reclaims every milestone that is still `Pending` or
    ///         `Submitted`. Disputed milestones are excluded and stay frozen for the arbiter.
    /// @param escrowId Escrow id.
    function refund(uint256 escrowId) external nonReentrant escrowExists(escrowId) {
        Escrow storage e = _escrows[escrowId];
        if (msg.sender != e.client) revert NotClient(msg.sender);
        if (block.timestamp <= e.deadline) revert DeadlineNotPassed(e.deadline);

        uint256 total;
        uint256 count = e.milestoneCount;
        for (uint256 i; i < count; ++i) {
            Milestone storage m = _milestones[escrowId][i];
            if (m.status == Status.Pending || m.status == Status.Submitted) {
                m.status = Status.Refunded;
                total += m.amount;
                emit MilestoneRefunded(escrowId, i, m.amount);
            }
        }
        if (total == 0) revert NothingToRefund();

        _release(e, total);
        IERC20(e.token).safeTransfer(e.client, total);
        emit EscrowRefunded(escrowId, e.client, total);
    }

    /*//////////////////////////////////////////////////////////////
                              VIEW FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @notice Returns an escrow's data.
    function getEscrow(uint256 escrowId)
        external
        view
        escrowExists(escrowId)
        returns (Escrow memory)
    {
        return _escrows[escrowId];
    }

    /// @notice Returns a single milestone.
    function getMilestone(uint256 escrowId, uint256 index)
        external
        view
        escrowExists(escrowId)
        returns (Milestone memory)
    {
        return _getMilestone(_escrows[escrowId], escrowId, index);
    }

    /// @notice Returns all milestones of an escrow.
    function getMilestones(uint256 escrowId)
        external
        view
        escrowExists(escrowId)
        returns (Milestone[] memory milestones)
    {
        uint256 count = _escrows[escrowId].milestoneCount;
        milestones = new Milestone[](count);
        for (uint256 i; i < count; ++i) {
            milestones[i] = _milestones[escrowId][i];
        }
    }

    /*//////////////////////////////////////////////////////////////
                            INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev Split out of `createEscrow` to avoid "stack too deep" without enabling `via_ir`.
    function _emitCreated(
        uint256 escrowId,
        Escrow storage e,
        uint256 total,
        uint256[] calldata milestoneAmounts
    ) private {
        emit EscrowCreated(
            escrowId,
            e.client,
            e.freelancer,
            e.arbiter,
            e.token,
            total,
            e.deadline,
            milestoneAmounts,
            e.metadataURI
        );
    }

    function _getMilestone(Escrow storage e, uint256 escrowId, uint256 index)
        private
        view
        returns (Milestone storage)
    {
        if (index >= e.milestoneCount) revert MilestoneNotFound(escrowId, index);
        return _milestones[escrowId][index];
    }

    /// @dev Book-keeping for funds leaving the contract. Called BEFORE any token transfer.
    function _release(Escrow storage e, uint256 amount) private {
        e.locked -= amount;
        totalLocked[e.token] -= amount;
    }
}
