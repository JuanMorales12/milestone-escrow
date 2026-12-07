// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {MilestoneEscrow} from "../src/MilestoneEscrow.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";

/// @notice Dry-runs the deployment script locally (no network, no real keys).
/// @dev Env-free on purpose: forge runs tests in parallel and process env vars are global.
contract DeployScriptTest is Test {
    // Throwaway key that only exists inside these tests.
    uint256 internal constant TEST_KEY = 1;
    Deploy internal deployer;

    function setUp() public {
        deployer = new Deploy();
    }

    function test_deploy_onBaseSepoliaWithDefaultUsdc() public {
        vm.chainId(84_532);
        address usdc = deployer.BASE_SEPOLIA_USDC();
        vm.etch(usdc, address(new MockUSDC()).code);
        MilestoneEscrow escrow = deployer.deploy(TEST_KEY, usdc, false);
        assertEq(escrow.escrowCount(), 0);
        assertGt(address(escrow).code.length, 0);
    }

    function test_deploy_revertsOnWrongChain() public {
        vm.chainId(1);
        address token = address(new MockUSDC());
        vm.expectRevert(abi.encodeWithSelector(Deploy.WrongChain.selector, 1, 84_532));
        deployer.deploy(TEST_KEY, token, false);
    }

    function test_deploy_anyChainOverride() public {
        vm.chainId(31_337);
        MilestoneEscrow escrow = deployer.deploy(TEST_KEY, address(new MockUSDC()), true);
        assertGt(address(escrow).code.length, 0);
    }

    function test_deploy_revertsWhenTokenMissing() public {
        vm.chainId(84_532);
        vm.expectRevert(abi.encodeWithSelector(Deploy.TokenNotDeployed.selector, address(0xdead)));
        deployer.deploy(TEST_KEY, address(0xdead), false);
    }

    function test_run_readsEnv() public {
        vm.chainId(84_532);
        vm.etch(deployer.BASE_SEPOLIA_USDC(), address(new MockUSDC()).code);
        vm.setEnv(
            "PRIVATE_KEY", "0x0000000000000000000000000000000000000000000000000000000000000001"
        );
        MilestoneEscrow escrow = deployer.run();
        assertGt(address(escrow).code.length, 0);
    }
}
