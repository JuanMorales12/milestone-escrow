// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {MilestoneEscrow} from "../../src/MilestoneEscrow.sol";
import {MockUSDC} from "../mocks/MockUSDC.sol";
import {Handler} from "./Handler.sol";

/// @notice Stateful invariant tests: random sequences of every public action must never break
///         fund conservation or pay a milestone twice.
contract MilestoneEscrowInvariantTest is StdInvariant, Test {
    MilestoneEscrow internal escrow;
    MockUSDC internal usdc;
    Handler internal handler;

    function setUp() public {
        escrow = new MilestoneEscrow();
        usdc = new MockUSDC();
        handler = new Handler(escrow, usdc);

        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](7);
        selectors[0] = Handler.create.selector;
        selectors[1] = Handler.submit.selector;
        selectors[2] = Handler.approve.selector;
        selectors[3] = Handler.dispute.selector;
        selectors[4] = Handler.resolve.selector;
        selectors[5] = Handler.refund.selector;
        selectors[6] = Handler.warp.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    /// @dev The token balance of the contract is exactly the funds it owes (nobody donates here).
    function invariant_balanceEqualsTotalLocked() public view {
        assertEq(usdc.balanceOf(address(escrow)), escrow.totalLocked(address(usdc)));
    }

    /// @dev totalLocked == sum of per-escrow `locked` == sum of milestones still holding funds.
    function invariant_lockedEqualsSumOfOpenMilestones() public view {
        uint256 sumLocked;
        uint256 count = escrow.escrowCount();
        for (uint256 id = 1; id <= count; ++id) {
            MilestoneEscrow.Escrow memory e = escrow.getEscrow(id);
            MilestoneEscrow.Milestone[] memory ms = escrow.getMilestones(id);
            uint256 open;
            for (uint256 i; i < ms.length; ++i) {
                MilestoneEscrow.Status s = ms[i].status;
                if (
                    s == MilestoneEscrow.Status.Pending || s == MilestoneEscrow.Status.Submitted
                        || s == MilestoneEscrow.Status.Disputed
                ) open += ms[i].amount;
            }
            assertEq(e.locked, open, "escrow.locked != open milestones");
            sumLocked += e.locked;
        }
        assertEq(escrow.totalLocked(address(usdc)), sumLocked, "totalLocked != sum(escrow.locked)");
    }

    /// @dev Money in == money out + money still locked, globally and per escrow.
    ///      A double payout would push `paidOut` above `deposited - locked`.
    function invariant_depositsEqualPayoutsPlusLocked() public view {
        assertEq(
            handler.ghostDeposited(), handler.ghostPaidOut() + escrow.totalLocked(address(usdc))
        );
        uint256 count = escrow.escrowCount();
        for (uint256 id = 1; id <= count; ++id) {
            assertEq(
                handler.ghostDepositOf(id),
                handler.ghostPaidOutOf(id) + escrow.getEscrow(id).locked,
                "per-escrow conservation"
            );
        }
    }

    /// @dev A milestone is paid out at most once, and only terminal statuses have been paid.
    function invariant_noDoublePayouts() public view {
        uint256 count = escrow.escrowCount();
        for (uint256 id = 1; id <= count; ++id) {
            MilestoneEscrow.Milestone[] memory ms = escrow.getMilestones(id);
            for (uint256 i; i < ms.length; ++i) {
                uint256 payouts = handler.payoutsOfMilestone(id, i);
                assertLe(payouts, 1, "milestone paid more than once");
                MilestoneEscrow.Status s = ms[i].status;
                if (s == MilestoneEscrow.Status.Approved || s == MilestoneEscrow.Status.Resolved) {
                    assertEq(payouts, 1, "terminal milestone without payout");
                } else {
                    assertEq(payouts, 0, "payout without terminal status");
                }
            }
        }
    }

    /// @dev Not an assertion: logs how often each action actually executed (visible with `-vv`).
    function afterInvariant() public view {
        console2.log("create:", handler.calls_create());
        console2.log("submit:", handler.calls_submit());
        console2.log("approve:", handler.calls_approve());
        console2.log("dispute:", handler.calls_dispute());
        console2.log("resolve:", handler.calls_resolve());
        console2.log("refund:", handler.calls_refund());
    }
}
