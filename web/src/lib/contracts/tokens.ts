import { erc20Abi, parseAbi } from "viem";

/** ERC-20 plus the public `mint` of MockUSDC (only used on the local anvil setup). */
export const mintableErc20Abi = [
  ...erc20Abi,
  ...parseAbi(["function mint(address to, uint256 amount)"]),
] as const;

/**
 * Custom errors that can bubble up from the token (OpenZeppelin v5) or the guard while the escrow
 * pulls funds. They are not part of the escrow ABI, but we need them to decode revert data.
 */
export const externalErrorsAbi = parseAbi([
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error SafeERC20FailedOperation(address token)",
  "error ReentrancyGuardReentrantCall()",
]);
