// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {MilestoneEscrow} from "../../src/MilestoneEscrow.sol";

/// @notice Test-only ERC-777-like token: calls back into the escrow when it pays the recipient.
/// @dev Used to prove `nonReentrant` blocks re-entry during payouts.
contract ReentrantToken is ERC20 {
    MilestoneEscrow public escrow;
    uint256 public targetId;
    uint256 public targetIndex;
    bool public armed;
    bool public reentered;
    bool public reentryBlocked;

    constructor() ERC20("Reentrant", "RE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(MilestoneEscrow escrow_, uint256 id, uint256 index) external {
        escrow = escrow_;
        targetId = id;
        targetIndex = index;
        armed = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        // Fire only when the escrow pays out, not while it is being funded.
        if (armed && from == address(escrow)) {
            armed = false;
            reentered = true;
            try escrow.approveMilestone(targetId, targetIndex) {}
            catch {
                reentryBlocked = true;
            }
        }
    }
}
