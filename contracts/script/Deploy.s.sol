// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {MilestoneEscrow} from "../src/MilestoneEscrow.sol";

/// @notice Deploys MilestoneEscrow (token-agnostic, no constructor args) to Base Sepolia.
/// @dev Environment variables:
///      - PRIVATE_KEY    (required) deployer key. Use a throwaway testnet-only wallet.
///      - USDC_ADDRESS   (optional) token the dApp will use. Defaults to Circle's official Base
///                       Sepolia USDC. The contract itself does not store it (any ERC-20 works);
///                       the script only sanity-checks that it exists and logs it for the frontend.
///      - ALLOW_ANY_CHAIN (optional, "true") skips the Base Sepolia chain-id guard (e.g. for anvil).
///
///      Usage (after copying .env.example to .env):
///        forge script script/Deploy.s.sol:Deploy --rpc-url base_sepolia --broadcast --verify
contract Deploy is Script {
    /// @notice Circle's official USDC on Base Sepolia (6 decimals).
    /// @dev Source: https://developers.circle.com/stablecoins/usdc-contract-addresses
    address public constant BASE_SEPOLIA_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;

    /// @notice Base Sepolia chain id.
    uint256 public constant BASE_SEPOLIA_CHAIN_ID = 84_532;

    error WrongChain(uint256 actual, uint256 expected);
    error TokenNotDeployed(address token);

    /// @notice Entry point for `forge script`: reads the configuration from the environment.
    function run() external returns (MilestoneEscrow) {
        return deploy(
            vm.envUint("PRIVATE_KEY"),
            vm.envOr("USDC_ADDRESS", BASE_SEPOLIA_USDC),
            vm.envOr("ALLOW_ANY_CHAIN", false)
        );
    }

    /// @notice Deploys with explicit parameters (env-free, so it is unit-testable).
    function deploy(uint256 deployerKey, address usdc, bool allowAnyChain)
        public
        returns (MilestoneEscrow escrow)
    {
        if (block.chainid != BASE_SEPOLIA_CHAIN_ID && !allowAnyChain) {
            revert WrongChain(block.chainid, BASE_SEPOLIA_CHAIN_ID);
        }
        if (usdc.code.length == 0) revert TokenNotDeployed(usdc);

        vm.startBroadcast(deployerKey);
        escrow = new MilestoneEscrow();
        vm.stopBroadcast();

        console2.log("MilestoneEscrow deployed at:", address(escrow));
        console2.log("Chain id:", block.chainid);
        console2.log("USDC to use:", usdc);
    }
}
