// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {MilestoneEscrow} from "../src/MilestoneEscrow.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";
import {FeeOnTransferToken} from "./mocks/FeeOnTransferToken.sol";
import {ReentrantToken} from "./mocks/ReentrantToken.sol";

contract MilestoneEscrowBase is Test {
    MilestoneEscrow internal escrow;
    MockUSDC internal usdc;

    address internal client = makeAddr("client");
    address internal freelancer = makeAddr("freelancer");
    address internal arbiter = makeAddr("arbiter");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant M0 = 1000e6;
    uint256 internal constant M1 = 2000e6;
    uint256 internal constant M2 = 3000e6;
    uint256 internal constant TOTAL = M0 + M1 + M2;
    uint64 internal deadline;

    string internal constant META = "ipfs://agreement";
    string internal constant DELIVERY = "ipfs://delivery";

    // Mirror of the contract events (for vm.expectEmit).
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
    event MilestoneSubmitted(
        uint256 indexed escrowId,
        uint256 indexed index,
        address indexed freelancer,
        string deliveryURI
    );
    event MilestoneApproved(
        uint256 indexed escrowId, uint256 indexed index, address indexed freelancer, uint256 amount
    );
    event DisputeOpened(
        uint256 indexed escrowId, uint256 indexed index, address indexed openedBy, address arbiter
    );
    event DisputeResolved(
        uint256 indexed escrowId,
        uint256 indexed index,
        address indexed arbiter,
        uint16 freelancerBps,
        uint256 freelancerAmount,
        uint256 clientAmount
    );
    event MilestoneRefunded(uint256 indexed escrowId, uint256 indexed index, uint256 amount);
    event EscrowRefunded(uint256 indexed escrowId, address indexed client, uint256 totalRefunded);

    function setUp() public virtual {
        escrow = new MilestoneEscrow();
        usdc = new MockUSDC();
        deadline = uint64(block.timestamp + 30 days);
        usdc.mint(client, 1_000_000e6);
        vm.prank(client);
        usdc.approve(address(escrow), type(uint256).max);
    }

    function _amounts() internal pure returns (uint256[] memory a) {
        a = new uint256[](3);
        a[0] = M0;
        a[1] = M1;
        a[2] = M2;
    }

    function _create() internal returns (uint256 id) {
        vm.prank(client);
        id = escrow.createEscrow(freelancer, arbiter, address(usdc), _amounts(), deadline, META);
    }

    function _status(uint256 id, uint256 index) internal view returns (MilestoneEscrow.Status) {
        return escrow.getMilestone(id, index).status;
    }

    function _submit(uint256 id, uint256 index) internal {
        vm.prank(freelancer);
        escrow.submitMilestone(id, index, DELIVERY);
    }

    function _dispute(uint256 id, uint256 index) internal {
        vm.prank(client);
        escrow.openDispute(id, index);
    }
}

contract CreateEscrowTest is MilestoneEscrowBase {
    function test_create_storesDataAndPullsFunds() public {
        vm.expectEmit(true, true, true, true);
        emit EscrowCreated(
            1, client, freelancer, arbiter, address(usdc), TOTAL, deadline, _amounts(), META
        );
        uint256 id = _create();

        assertEq(id, 1);
        assertEq(escrow.escrowCount(), 1);
        MilestoneEscrow.Escrow memory e = escrow.getEscrow(id);
        assertEq(e.client, client);
        assertEq(e.freelancer, freelancer);
        assertEq(e.arbiter, arbiter);
        assertEq(e.token, address(usdc));
        assertEq(e.deadline, deadline);
        assertEq(e.milestoneCount, 3);
        assertEq(e.locked, TOTAL);
        assertEq(e.metadataURI, META);

        assertEq(usdc.balanceOf(address(escrow)), TOTAL);
        assertEq(escrow.totalLocked(address(usdc)), TOTAL);
        assertEq(usdc.balanceOf(client), 1_000_000e6 - TOTAL);

        MilestoneEscrow.Milestone[] memory ms = escrow.getMilestones(id);
        assertEq(ms.length, 3);
        assertEq(ms[1].amount, M1);
        assertEq(uint8(ms[1].status), uint8(MilestoneEscrow.Status.Pending));
    }

    function test_create_idsAreSequential() public {
        assertEq(_create(), 1);
        assertEq(_create(), 2);
        assertEq(escrow.totalLocked(address(usdc)), TOTAL * 2);
    }

    function test_create_revertsOnZeroAddresses() public {
        vm.startPrank(client);
        vm.expectRevert(MilestoneEscrow.ZeroAddress.selector);
        escrow.createEscrow(address(0), arbiter, address(usdc), _amounts(), deadline, META);
        vm.expectRevert(MilestoneEscrow.ZeroAddress.selector);
        escrow.createEscrow(freelancer, address(0), address(usdc), _amounts(), deadline, META);
        vm.expectRevert(MilestoneEscrow.ZeroAddress.selector);
        escrow.createEscrow(freelancer, arbiter, address(0), _amounts(), deadline, META);
        vm.stopPrank();
    }

    function test_create_revertsWhenPartiesOverlap() public {
        vm.startPrank(client);
        vm.expectRevert(MilestoneEscrow.SameParty.selector);
        escrow.createEscrow(client, arbiter, address(usdc), _amounts(), deadline, META);
        vm.expectRevert(MilestoneEscrow.SameParty.selector);
        escrow.createEscrow(freelancer, client, address(usdc), _amounts(), deadline, META);
        vm.expectRevert(MilestoneEscrow.SameParty.selector);
        escrow.createEscrow(freelancer, freelancer, address(usdc), _amounts(), deadline, META);
        vm.stopPrank();
    }

    function test_create_revertsOnNoMilestones() public {
        uint256[] memory empty = new uint256[](0);
        vm.prank(client);
        vm.expectRevert(MilestoneEscrow.NoMilestones.selector);
        escrow.createEscrow(freelancer, arbiter, address(usdc), empty, deadline, META);
    }

    function test_create_revertsOnTooManyMilestones() public {
        uint256[] memory many = new uint256[](21);
        for (uint256 i; i < 21; ++i) {
            many[i] = 1e6;
        }
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.TooManyMilestones.selector, 21, 20));
        escrow.createEscrow(freelancer, arbiter, address(usdc), many, deadline, META);
    }

    function test_create_allowsMaxMilestones() public {
        uint256[] memory max = new uint256[](20);
        for (uint256 i; i < 20; ++i) {
            max[i] = 1e6;
        }
        vm.prank(client);
        uint256 id = escrow.createEscrow(freelancer, arbiter, address(usdc), max, deadline, META);
        assertEq(escrow.getEscrow(id).milestoneCount, 20);
    }

    function test_create_revertsOnZeroAmount() public {
        uint256[] memory a = _amounts();
        a[1] = 0;
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.ZeroAmount.selector, 1));
        escrow.createEscrow(freelancer, arbiter, address(usdc), a, deadline, META);
    }

    function test_create_revertsOnAmountAboveUint128() public {
        uint256[] memory a = _amounts();
        a[2] = uint256(type(uint128).max) + 1;
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.AmountTooLarge.selector, 2));
        escrow.createEscrow(freelancer, arbiter, address(usdc), a, deadline, META);
    }

    function test_create_revertsOnPastOrCurrentDeadline() public {
        vm.startPrank(client);
        uint64 nowTs = uint64(block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.DeadlineNotInFuture.selector, nowTs));
        escrow.createEscrow(freelancer, arbiter, address(usdc), _amounts(), nowTs, META);
        vm.expectRevert(
            abi.encodeWithSelector(MilestoneEscrow.DeadlineNotInFuture.selector, nowTs - 1)
        );
        escrow.createEscrow(freelancer, arbiter, address(usdc), _amounts(), nowTs - 1, META);
        vm.stopPrank();
    }

    function test_create_revertsWithoutAllowance() public {
        usdc.mint(stranger, TOTAL);
        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(
                IERC20Errors.ERC20InsufficientAllowance.selector, address(escrow), 0, TOTAL
            )
        );
        escrow.createEscrow(freelancer, arbiter, address(usdc), _amounts(), deadline, META);
    }

    function test_create_revertsWithoutBalance() public {
        vm.startPrank(stranger);
        usdc.approve(address(escrow), TOTAL);
        vm.expectRevert(
            abi.encodeWithSelector(
                IERC20Errors.ERC20InsufficientBalance.selector, stranger, 0, TOTAL
            )
        );
        escrow.createEscrow(freelancer, arbiter, address(usdc), _amounts(), deadline, META);
        vm.stopPrank();
    }

    function test_create_rejectsFeeOnTransferToken() public {
        FeeOnTransferToken fee = new FeeOnTransferToken();
        fee.mint(client, TOTAL);
        vm.startPrank(client);
        fee.approve(address(escrow), TOTAL);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneEscrow.TransferAmountMismatch.selector, TOTAL, TOTAL - TOTAL / 100
            )
        );
        escrow.createEscrow(freelancer, arbiter, address(fee), _amounts(), deadline, META);
        vm.stopPrank();
    }
}

contract SubmitAndApproveTest is MilestoneEscrowBase {
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        id = _create();
    }

    function test_happyPath_allMilestones() public {
        for (uint256 i; i < 3; ++i) {
            vm.expectEmit(true, true, true, true);
            emit MilestoneSubmitted(id, i, freelancer, DELIVERY);
            _submit(id, i);
            assertEq(uint8(_status(id, i)), uint8(MilestoneEscrow.Status.Submitted));

            uint256 amount = escrow.getMilestone(id, i).amount;
            vm.expectEmit(true, true, true, true);
            emit MilestoneApproved(id, i, freelancer, amount);
            vm.prank(client);
            escrow.approveMilestone(id, i);
            assertEq(uint8(_status(id, i)), uint8(MilestoneEscrow.Status.Approved));
        }
        assertEq(usdc.balanceOf(freelancer), TOTAL);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(escrow.totalLocked(address(usdc)), 0);
        assertEq(escrow.getEscrow(id).locked, 0);
    }

    function test_approve_worksOutOfOrder() public {
        _submit(id, 2);
        vm.prank(client);
        escrow.approveMilestone(id, 2);
        assertEq(usdc.balanceOf(freelancer), M2);
        assertEq(uint8(_status(id, 0)), uint8(MilestoneEscrow.Status.Pending));
        assertEq(escrow.getEscrow(id).locked, M0 + M1);
    }

    function test_approve_allowedAfterDeadlineIfNotRefunded() public {
        _submit(id, 0);
        vm.warp(deadline + 1);
        vm.prank(client);
        escrow.approveMilestone(id, 0);
        assertEq(usdc.balanceOf(freelancer), M0);
    }

    function test_submit_onlyFreelancer() public {
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.NotFreelancer.selector, client));
        escrow.submitMilestone(id, 0, DELIVERY);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.NotFreelancer.selector, stranger));
        escrow.submitMilestone(id, 0, DELIVERY);
    }

    function test_submit_revertsAfterDeadline() public {
        vm.warp(deadline + 1);
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.DeadlinePassed.selector, deadline));
        escrow.submitMilestone(id, 0, DELIVERY);
    }

    function test_submit_atDeadlineStillAllowed() public {
        vm.warp(deadline);
        _submit(id, 0);
        assertEq(uint8(_status(id, 0)), uint8(MilestoneEscrow.Status.Submitted));
    }

    function test_submit_revertsOnBadIndexAndStatus() public {
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.MilestoneNotFound.selector, id, 3));
        escrow.submitMilestone(id, 3, DELIVERY);

        _submit(id, 0);
        vm.prank(freelancer);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneEscrow.InvalidStatus.selector, MilestoneEscrow.Status.Submitted
            )
        );
        escrow.submitMilestone(id, 0, DELIVERY);
    }

    function test_submit_revertsOnUnknownEscrow() public {
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.EscrowNotFound.selector, 0));
        escrow.submitMilestone(0, 0, DELIVERY);
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.EscrowNotFound.selector, 99));
        escrow.submitMilestone(99, 0, DELIVERY);
    }

    function test_approve_onlyClient() public {
        _submit(id, 0);
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.NotClient.selector, freelancer));
        escrow.approveMilestone(id, 0);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.NotClient.selector, stranger));
        escrow.approveMilestone(id, 0);
    }

    function test_approve_requiresSubmitted() public {
        vm.prank(client);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneEscrow.InvalidStatus.selector, MilestoneEscrow.Status.Pending
            )
        );
        escrow.approveMilestone(id, 0);
    }

    function test_approve_cannotPayTwice() public {
        _submit(id, 0);
        vm.startPrank(client);
        escrow.approveMilestone(id, 0);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneEscrow.InvalidStatus.selector, MilestoneEscrow.Status.Approved
            )
        );
        escrow.approveMilestone(id, 0);
        vm.stopPrank();
    }

    function test_approve_revertsOnBadIndex() public {
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.MilestoneNotFound.selector, id, 7));
        escrow.approveMilestone(id, 7);
    }

    function test_views_revertOnUnknownEscrow() public {
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.EscrowNotFound.selector, 5));
        escrow.getEscrow(5);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.EscrowNotFound.selector, 5));
        escrow.getMilestones(5);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.EscrowNotFound.selector, 5));
        escrow.getMilestone(5, 0);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.MilestoneNotFound.selector, id, 3));
        escrow.getMilestone(id, 3);
    }

    function test_reentrancy_onPayoutIsBlocked() public {
        ReentrantToken re = new ReentrantToken();
        re.mint(client, TOTAL);
        vm.startPrank(client);
        re.approve(address(escrow), TOTAL);
        uint256 rid =
            escrow.createEscrow(freelancer, arbiter, address(re), _amounts(), deadline, META);
        vm.stopPrank();

        _submit(rid, 0);
        _submit(rid, 1);
        re.arm(escrow, rid, 1);

        vm.prank(client);
        escrow.approveMilestone(rid, 0);

        assertTrue(re.reentered());
        assertTrue(re.reentryBlocked());
        // The re-entrant approval of milestone 1 did not go through.
        assertEq(uint8(escrow.getMilestone(rid, 1).status), uint8(MilestoneEscrow.Status.Submitted));
        assertEq(re.balanceOf(freelancer), M0);
    }
}

contract RefundTest is MilestoneEscrowBase {
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        id = _create();
    }

    function test_refund_afterDeadlineReturnsEverythingUnreleased() public {
        _submit(id, 0);
        vm.prank(client);
        escrow.approveMilestone(id, 0); // M0 paid
        _submit(id, 1); // M1 submitted but never approved

        vm.warp(deadline + 1);
        uint256 before = usdc.balanceOf(client);

        vm.expectEmit(true, true, false, true);
        emit MilestoneRefunded(id, 1, M1);
        vm.expectEmit(true, true, false, true);
        emit MilestoneRefunded(id, 2, M2);
        vm.expectEmit(true, true, false, true);
        emit EscrowRefunded(id, client, M1 + M2);
        vm.prank(client);
        escrow.refund(id);

        assertEq(usdc.balanceOf(client), before + M1 + M2);
        assertEq(usdc.balanceOf(freelancer), M0);
        assertEq(uint8(_status(id, 0)), uint8(MilestoneEscrow.Status.Approved));
        assertEq(uint8(_status(id, 1)), uint8(MilestoneEscrow.Status.Refunded));
        assertEq(uint8(_status(id, 2)), uint8(MilestoneEscrow.Status.Refunded));
        assertEq(escrow.totalLocked(address(usdc)), 0);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_refund_revertsBeforeOrAtDeadline() public {
        vm.prank(client);
        vm.expectRevert(
            abi.encodeWithSelector(MilestoneEscrow.DeadlineNotPassed.selector, deadline)
        );
        escrow.refund(id);

        vm.warp(deadline); // `>` deadline is required
        vm.prank(client);
        vm.expectRevert(
            abi.encodeWithSelector(MilestoneEscrow.DeadlineNotPassed.selector, deadline)
        );
        escrow.refund(id);
    }

    function test_refund_onlyClient() public {
        vm.warp(deadline + 1);
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.NotClient.selector, freelancer));
        escrow.refund(id);
    }

    function test_refund_cannotBeCalledTwice() public {
        vm.warp(deadline + 1);
        vm.startPrank(client);
        escrow.refund(id);
        vm.expectRevert(MilestoneEscrow.NothingToRefund.selector);
        escrow.refund(id);
        vm.stopPrank();
    }

    function test_refund_excludesDisputedMilestones() public {
        _dispute(id, 1);
        vm.warp(deadline + 1);
        vm.prank(client);
        escrow.refund(id);

        assertEq(uint8(_status(id, 1)), uint8(MilestoneEscrow.Status.Disputed));
        assertEq(escrow.getEscrow(id).locked, M1);
        assertEq(usdc.balanceOf(address(escrow)), M1);
    }

    function test_refund_noFundsWhenEverythingPaid() public {
        for (uint256 i; i < 3; ++i) {
            _submit(id, i);
            vm.prank(client);
            escrow.approveMilestone(id, i);
        }
        vm.warp(deadline + 1);
        vm.prank(client);
        vm.expectRevert(MilestoneEscrow.NothingToRefund.selector);
        escrow.refund(id);
    }

    function test_refund_blocksLateApprovalOfRefundedMilestone() public {
        _submit(id, 0);
        vm.warp(deadline + 1);
        vm.startPrank(client);
        escrow.refund(id);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneEscrow.InvalidStatus.selector, MilestoneEscrow.Status.Refunded
            )
        );
        escrow.approveMilestone(id, 0);
        vm.stopPrank();
    }

    function test_refund_revertsOnUnknownEscrow() public {
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.EscrowNotFound.selector, 9));
        escrow.refund(9);
    }
}

contract DisputeTest is MilestoneEscrowBase {
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        id = _create();
    }

    function test_openDispute_byClientOnPending() public {
        vm.expectEmit(true, true, true, true);
        emit DisputeOpened(id, 0, client, arbiter);
        _dispute(id, 0);
        assertEq(uint8(_status(id, 0)), uint8(MilestoneEscrow.Status.Disputed));
    }

    function test_openDispute_byFreelancerOnSubmitted() public {
        _submit(id, 0);
        vm.prank(freelancer);
        escrow.openDispute(id, 0);
        assertEq(uint8(_status(id, 0)), uint8(MilestoneEscrow.Status.Disputed));
    }

    function test_openDispute_blocksApproveAndSubmit() public {
        _submit(id, 0);
        _dispute(id, 0);
        vm.prank(client);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneEscrow.InvalidStatus.selector, MilestoneEscrow.Status.Disputed
            )
        );
        escrow.approveMilestone(id, 0);

        _dispute(id, 1);
        vm.prank(freelancer);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneEscrow.InvalidStatus.selector, MilestoneEscrow.Status.Disputed
            )
        );
        escrow.submitMilestone(id, 1, DELIVERY);
    }

    function test_openDispute_onlyParties() public {
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.NotParty.selector, arbiter));
        escrow.openDispute(id, 0);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.NotParty.selector, stranger));
        escrow.openDispute(id, 0);
    }

    function test_openDispute_revertsAfterDeadline() public {
        vm.warp(deadline + 1);
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.DeadlinePassed.selector, deadline));
        escrow.openDispute(id, 0);
    }

    function test_openDispute_revertsOnTerminalOrDisputed() public {
        _submit(id, 0);
        vm.prank(client);
        escrow.approveMilestone(id, 0);
        vm.prank(client);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneEscrow.InvalidStatus.selector, MilestoneEscrow.Status.Approved
            )
        );
        escrow.openDispute(id, 0);

        _dispute(id, 1);
        vm.prank(freelancer);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneEscrow.InvalidStatus.selector, MilestoneEscrow.Status.Disputed
            )
        );
        escrow.openDispute(id, 1);
    }

    function test_openDispute_revertsOnBadIndex() public {
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.MilestoneNotFound.selector, id, 3));
        escrow.openDispute(id, 3);
    }

    function _resolveAndCheck(uint16 bps) internal {
        _submit(id, 1);
        _dispute(id, 1);
        uint256 fl = (M1 * bps) / 10_000;
        uint256 cl = M1 - fl;
        uint256 clientBefore = usdc.balanceOf(client);

        vm.expectEmit(true, true, true, true);
        emit DisputeResolved(id, 1, arbiter, bps, fl, cl);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 1, bps);

        assertEq(usdc.balanceOf(freelancer), fl);
        assertEq(usdc.balanceOf(client), clientBefore + cl);
        assertEq(uint8(_status(id, 1)), uint8(MilestoneEscrow.Status.Resolved));
        assertEq(escrow.getEscrow(id).locked, M0 + M2);
        assertEq(escrow.totalLocked(address(usdc)), M0 + M2);
        assertEq(usdc.balanceOf(address(escrow)), M0 + M2);
    }

    function test_resolve_0percent() public {
        _resolveAndCheck(0);
    }

    function test_resolve_50percent() public {
        _resolveAndCheck(5000);
    }

    function test_resolve_100percent() public {
        _resolveAndCheck(10_000);
    }

    function test_resolve_roundingDustGoesToClient() public {
        uint256[] memory a = new uint256[](1);
        a[0] = 3;
        vm.prank(client);
        uint256 rid = escrow.createEscrow(freelancer, arbiter, address(usdc), a, deadline, META);
        _dispute(rid, 0);
        vm.prank(arbiter);
        escrow.resolveDispute(rid, 0, 5000); // 3 * 50% = 1.5 -> freelancer 1, client 2
        assertEq(usdc.balanceOf(freelancer), 1);
        assertEq(usdc.balanceOf(address(escrow)), TOTAL); // only the first escrow's funds remain
    }

    function test_resolve_onlyArbiter() public {
        _dispute(id, 0);
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.NotArbiter.selector, client));
        escrow.resolveDispute(id, 0, 5000);
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.NotArbiter.selector, freelancer));
        escrow.resolveDispute(id, 0, 10_000);
    }

    function test_resolve_revertsOnInvalidBps() public {
        _dispute(id, 0);
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.InvalidBps.selector, 10_001));
        escrow.resolveDispute(id, 0, 10_001);
    }

    function test_resolve_requiresDisputedAndCannotRepeat() public {
        vm.prank(arbiter);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneEscrow.InvalidStatus.selector, MilestoneEscrow.Status.Pending
            )
        );
        escrow.resolveDispute(id, 0, 5000);

        _dispute(id, 0);
        vm.startPrank(arbiter);
        escrow.resolveDispute(id, 0, 5000);
        vm.expectRevert(
            abi.encodeWithSelector(
                MilestoneEscrow.InvalidStatus.selector, MilestoneEscrow.Status.Resolved
            )
        );
        escrow.resolveDispute(id, 0, 5000);
        vm.stopPrank();
    }

    function test_resolve_workableAfterDeadline() public {
        _dispute(id, 0);
        vm.warp(deadline + 365 days);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 0, 10_000);
        assertEq(usdc.balanceOf(freelancer), M0);
    }

    function test_resolve_revertsOnBadIndex() public {
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.MilestoneNotFound.selector, id, 5));
        escrow.resolveDispute(id, 5, 0);
    }
}

/// @notice Property-based tests (each run with 1,000 random inputs, see foundry.toml).
contract MilestoneEscrowFuzzTest is MilestoneEscrowBase {
    function _boundedAmounts(uint256 seed, uint256 count)
        internal
        pure
        returns (uint256[] memory a)
    {
        a = new uint256[](count);
        for (uint256 i; i < count; ++i) {
            a[i] = bound(uint256(keccak256(abi.encode(seed, i))), 1, 100_000e6);
        }
    }

    function _sum(uint256[] memory a) internal pure returns (uint256 s) {
        for (uint256 i; i < a.length; ++i) {
            s += a[i];
        }
    }

    function testFuzz_create_lockedEqualsSumOfAmounts(uint256 seed, uint8 countRaw) public {
        uint256 count = bound(countRaw, 1, 20);
        uint256[] memory a = _boundedAmounts(seed, count);
        uint256 total = _sum(a);
        usdc.mint(client, total);

        vm.prank(client);
        uint256 id = escrow.createEscrow(freelancer, arbiter, address(usdc), a, deadline, META);

        assertEq(escrow.getEscrow(id).locked, total);
        assertEq(escrow.totalLocked(address(usdc)), total);
        assertEq(usdc.balanceOf(address(escrow)), total);
        assertEq(escrow.getEscrow(id).milestoneCount, count);
    }

    function testFuzz_create_revertsWhenTooManyMilestones(uint8 countRaw) public {
        uint256 count = bound(countRaw, 21, 255);
        uint256[] memory a = new uint256[](count);
        for (uint256 i; i < count; ++i) {
            a[i] = 1;
        }
        vm.prank(client);
        vm.expectRevert(
            abi.encodeWithSelector(MilestoneEscrow.TooManyMilestones.selector, count, 20)
        );
        escrow.createEscrow(freelancer, arbiter, address(usdc), a, deadline, META);
    }

    function testFuzz_create_revertsOnPastDeadline(uint64 pastDeadline) public {
        pastDeadline = uint64(bound(pastDeadline, 0, block.timestamp));
        vm.prank(client);
        vm.expectRevert(
            abi.encodeWithSelector(MilestoneEscrow.DeadlineNotInFuture.selector, pastDeadline)
        );
        escrow.createEscrow(freelancer, arbiter, address(usdc), _amounts(), pastDeadline, META);
    }

    function testFuzz_approve_paysExactAmountOfAnyMilestone(
        uint256 seed,
        uint8 countRaw,
        uint8 idxRaw
    ) public {
        uint256 count = bound(countRaw, 1, 20);
        uint256 index = bound(idxRaw, 0, count - 1);
        uint256[] memory a = _boundedAmounts(seed, count);
        uint256 total = _sum(a);
        usdc.mint(client, total);
        vm.prank(client);
        uint256 id = escrow.createEscrow(freelancer, arbiter, address(usdc), a, deadline, META);

        _submit(id, index);
        vm.prank(client);
        escrow.approveMilestone(id, index);

        assertEq(usdc.balanceOf(freelancer), a[index]);
        assertEq(escrow.getEscrow(id).locked, total - a[index]);
        assertEq(usdc.balanceOf(address(escrow)), total - a[index]);
    }

    function testFuzz_resolve_splitIsExactAndConserved(uint256 amount, uint16 bps) public {
        amount = bound(amount, 1, type(uint128).max / 2);
        bps = uint16(bound(bps, 0, 10_000));
        uint256[] memory a = new uint256[](1);
        a[0] = amount;
        usdc.mint(client, amount);
        vm.prank(client);
        uint256 id = escrow.createEscrow(freelancer, arbiter, address(usdc), a, deadline, META);
        _dispute(id, 0);

        uint256 clientBefore = usdc.balanceOf(client);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 0, bps);

        uint256 fl = usdc.balanceOf(freelancer);
        uint256 cl = usdc.balanceOf(client) - clientBefore;
        assertEq(fl, (amount * bps) / 10_000);
        assertEq(fl + cl, amount); // nothing created or lost
        assertGe(cl, amount - fl);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(escrow.totalLocked(address(usdc)), 0);
    }

    function testFuzz_resolve_revertsOnBpsAbove100(uint16 bps) public {
        bps = uint16(bound(bps, 10_001, type(uint16).max));
        uint256 id = _create();
        _dispute(id, 0);
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(MilestoneEscrow.InvalidBps.selector, bps));
        escrow.resolveDispute(id, 0, bps);
    }

    function testFuzz_refund_returnsAllUnreleased(
        uint256 seed,
        uint8 countRaw,
        uint8 paidMask,
        uint32 late
    ) public {
        uint256 count = bound(countRaw, 1, 20);
        uint256[] memory a = _boundedAmounts(seed, count);
        uint256 total = _sum(a);
        usdc.mint(client, total);
        vm.prank(client);
        uint256 id = escrow.createEscrow(freelancer, arbiter, address(usdc), a, deadline, META);

        uint256 paid;
        for (uint256 i; i < count && i < 8; ++i) {
            if ((paidMask >> i) & 1 == 1) {
                _submit(id, i);
                vm.prank(client);
                escrow.approveMilestone(id, i);
                paid += a[i];
            }
        }

        vm.warp(uint256(deadline) + 1 + late);
        uint256 clientBefore = usdc.balanceOf(client);
        if (paid == total) {
            vm.prank(client);
            vm.expectRevert(MilestoneEscrow.NothingToRefund.selector);
            escrow.refund(id);
        } else {
            vm.prank(client);
            escrow.refund(id);
            assertEq(usdc.balanceOf(client) - clientBefore, total - paid);
        }
        assertEq(usdc.balanceOf(freelancer), paid);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(escrow.totalLocked(address(usdc)), 0);
    }

    function testFuzz_refund_revertsAtOrBeforeDeadline(uint256 t) public {
        uint256 id = _create();
        t = bound(t, block.timestamp, deadline);
        vm.warp(t);
        vm.prank(client);
        vm.expectRevert(
            abi.encodeWithSelector(MilestoneEscrow.DeadlineNotPassed.selector, deadline)
        );
        escrow.refund(id);
    }

    function testFuzz_accessControl_strangerCanDoNothing(address caller, uint256 index) public {
        vm.assume(caller != client && caller != freelancer && caller != arbiter);
        uint256 id = _create();
        index = bound(index, 0, 2);
        vm.startPrank(caller);
        vm.expectRevert();
        escrow.submitMilestone(id, index, DELIVERY);
        vm.expectRevert();
        escrow.approveMilestone(id, index);
        vm.expectRevert();
        escrow.openDispute(id, index);
        vm.expectRevert();
        escrow.resolveDispute(id, index, 5000);
        vm.expectRevert();
        escrow.refund(id);
        vm.stopPrank();
    }
}
