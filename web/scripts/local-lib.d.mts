import type { Abi, Address, Chain, PublicClient, WalletClient, Transport, Account } from "viem";

export const RPC_URL: string;
export const contractsOut: string;
export function usdc(amount: number | string): bigint;
export function loadArtifact(file: string, name: string): { abi: Abi; bytecode: `0x${string}` };
export function clients(rpc?: string): {
  publicClient: PublicClient;
  walletFor: (account: Address) => WalletClient<Transport, Chain, Account>;
};
export interface LocalDeployment {
  usdcAddress: Address;
  escrowAddress: Address;
  deployBlock: bigint;
  accounts: { deployer: Address; client: Address; freelancer: Address; arbiter: Address; stranger: Address };
  usdcAbi: Abi;
  escrowAbi: Abi;
}
export function deployLocal(rpc?: string): Promise<LocalDeployment>;
export function seedDemo(ctx: LocalDeployment, rpc?: string): Promise<{ escrows: bigint }>;
