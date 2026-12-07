// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CommonBase} from "forge-std/Base.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {MilestoneEscrow} from "../../src/MilestoneEscrow.sol";
import {MockUSDC} from "../mocks/MockUSDC.sol";

/// @notice Drives random, mostly-valid sequences of actions against the escrow and keeps "ghost"
///         accounting (what went in, what went out) so invariants can be checked independently of
///         the contract's own bookkeeping.
contract Handler is CommonBase, StdCheats, StdUtils {
    MilestoneEscrow public immutable escrow;
    MockUSDC public immutable usdc;

    address[] public clients;
    address[] public freelancers;
    address[] public arbiters;

    // Ghost accounting.
    uint256 public ghostDeposited;
    uint256 public ghostPaidOut;
    mapping(uint256 escrowId => uint256) public ghostDepositOf;
    mapping(uint256 escrowId => uint256) public ghostPaidOutOf;
    mapping(uint256 escrowId => mapping(uint256 index => uint256)) public payoutsOfMilestone;

    // Call counters (to prove the handler actually exercises each path).
    uint256 public calls_create;
    uint256 public calls_submit;
    uint256 public calls_approve;
    uint256 public calls_dispute;
    uint256 public calls_resolve;
    uint256 public calls_refund;

    constructor(MilestoneEscrow escrow_, MockUSDC usdc_) {
        escrow = escrow_;
        usdc = usdc_;
        for (uint256 i; i < 3; ++i) {
            address c = address(uint160(0xC0000 + i));
            address f = address(uint160(0xF0000 + i));
            clients.push(c);
            freelancers.push(f);
            usdc.mint(c, type(uint96).max);
            vm.prank(c);
            usdc.approve(address(escrow_), type(uint256).max);
        }
        for (uint256 i; i < 2; ++i) {
            arbiters.push(address(uint160(0xA0000 + i)));
        }
    }

    function escrowIdsLength() external view returns (uint256) {
        return escrow.escrowCount();
    }

    function create(
        uint256 clientSeed,
        uint256 freelancerSeed,
        uint256 arbiterSeed,
        uint256 countSeed,
        uint256 amountSeed,
        uint256 deadlineSeed
    ) external {
        address c = clients[clientSeed % clients.length];
        address f = freelancers[freelancerSeed % freelancers.length];
        address a = arbiters[arbiterSeed % arbiters.length];
        uint256 count = bound(countSeed, 1, 20);
        uint256[] memory amounts = new uint256[](count);
        uint256 total;
        for (uint256 i; i < count; ++i) {
            amounts[i] = bound(uint256(keccak256(abi.encode(amountSeed, i))), 1, 50_000e6);
            total += amounts[i];
        }
        uint64 deadline = uint64(block.timestamp + bound(deadlineSeed, 1 hours, 90 days));

        vm.prank(c);
        uint256 id = escrow.createEscrow(f, a, address(usdc), amounts, deadline, "ipfs://meta");
        ghostDeposited += total;
        ghostDepositOf[id] = total;
        calls_create++;
    }

    function submit(uint256 idSeed, uint256 indexSeed) external {
        (bool ok, uint256 id, uint256 index, MilestoneEscrow.Escrow memory e) =
            _find(idSeed, indexSeed, MilestoneEscrow.Status.Pending, MilestoneEscrow.Status.Pending);
        if (!ok || block.timestamp > e.deadline) return;
        vm.prank(e.freelancer);
        escrow.submitMilestone(id, index, "ipfs://delivery");
        calls_submit++;
    }

    function approve(uint256 idSeed, uint256 indexSeed) external {
        (bool ok, uint256 id, uint256 index, MilestoneEscrow.Escrow memory e) = _find(
            idSeed, indexSeed, MilestoneEscrow.Status.Submitted, MilestoneEscrow.Status.Submitted
        );
        if (!ok) return;
        uint256 before = usdc.balanceOf(address(escrow));
        vm.prank(e.client);
        escrow.approveMilestone(id, index);
        _recordPayout(id, index, before);
        calls_approve++;
    }

    function dispute(uint256 idSeed, uint256 indexSeed, bool byClient) external {
        (bool ok, uint256 id, uint256 index, MilestoneEscrow.Escrow memory e) = _find(
            idSeed, indexSeed, MilestoneEscrow.Status.Pending, MilestoneEscrow.Status.Submitted
        );
        if (!ok || block.timestamp > e.deadline) return;
        vm.prank(byClient ? e.client : e.freelancer);
        escrow.openDispute(id, index);
        calls_dispute++;
    }

    function resolve(uint256 idSeed, uint256 indexSeed, uint256 bpsSeed) external {
        (bool ok, uint256 id, uint256 index, MilestoneEscrow.Escrow memory e) = _find(
            idSeed, indexSeed, MilestoneEscrow.Status.Disputed, MilestoneEscrow.Status.Disputed
        );
        if (!ok) return;
        uint256 before = usdc.balanceOf(address(escrow));
        vm.prank(e.arbiter);
        escrow.resolveDispute(id, index, uint16(bound(bpsSeed, 0, 10_000)));
        _recordPayout(id, index, before);
        calls_resolve++;
    }

    function refund(uint256 idSeed) external {
        uint256 count = escrow.escrowCount();
        if (count == 0) return;
        uint256 id = bound(idSeed, 1, count);
        MilestoneEscrow.Escrow memory e = escrow.getEscrow(id);
        if (block.timestamp <= e.deadline) return;
        uint256 before = usdc.balanceOf(address(escrow));
        vm.prank(e.client);
        escrow.refund(id);
        uint256 out = before - usdc.balanceOf(address(escrow));
        ghostPaidOut += out;
        ghostPaidOutOf[id] += out;
        calls_refund++;
    }

    function warp(uint256 secondsSeed) external {
        skip(bound(secondsSeed, 1 hours, 45 days));
    }

    /// @dev Picks a random escrow and returns the first milestone (scanning from a random start)
    ///      whose status is within [lo, hi]. `ok == false` when there is nothing to act on, so the
    ///      handler stays mostly valid instead of burning runs on guaranteed reverts.
    function _find(
        uint256 idSeed,
        uint256 indexSeed,
        MilestoneEscrow.Status lo,
        MilestoneEscrow.Status hi
    ) private view returns (bool ok, uint256 id, uint256 index, MilestoneEscrow.Escrow memory e) {
        uint256 count = escrow.escrowCount();
        if (count == 0) return (false, 0, 0, e);
        // Scan up to 5 escrows starting from a random one.
        uint256 start = bound(idSeed, 1, count);
        for (uint256 k; k < 5 && k < count; ++k) {
            id = ((start - 1 + k) % count) + 1;
            e = escrow.getEscrow(id);
            uint256 n = e.milestoneCount;
            uint256 first = indexSeed % n;
            for (uint256 j; j < n; ++j) {
                index = (first + j) % n;
                MilestoneEscrow.Status s = escrow.getMilestone(id, index).status;
                if (s >= lo && s <= hi) return (true, id, index, e);
            }
        }
        return (false, 0, 0, e);
    }

    function _recordPayout(uint256 id, uint256 index, uint256 balanceBefore) private {
        uint256 out = balanceBefore - usdc.balanceOf(address(escrow));
        ghostPaidOut += out;
        ghostPaidOutOf[id] += out;
        payoutsOfMilestone[id][index] += 1;
    }
}
