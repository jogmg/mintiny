import type { Abi, PublicClient } from 'viem';
import type { ChainReader, ContractRead } from './types';

/**
 * Adapt a viem `PublicClient` to the small reader interface the adapters use.
 * Keeping the adapters behind this interface makes them testable without RPC.
 */
export function createViemReader(client: PublicClient): ChainReader {
  return {
    readContract(call: ContractRead): Promise<unknown> {
      return client.readContract({
        address: call.address,
        abi: call.abi as Abi,
        functionName: call.functionName,
        args: call.args ? [...call.args] : [],
      } as never);
    },
    async call({ to, data }) {
      const result = await client.call({ to, data });
      return { data: result.data };
    },
    async getCode(address) {
      return client.getCode({ address });
    },
    async getBlockTimestamp() {
      const block = await client.getBlock({ blockTag: 'latest' });
      return Number(block.timestamp);
    },
  };
}
