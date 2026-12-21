import { ZERO_ADDRESS } from '../seadrop/abi';

export interface MintCandidate {
  id: string;
  abi: readonly unknown[];
  args: (quantity: bigint, wallet?: `0x${string}`) => readonly unknown[];
}

const ZERO_BYTES = '0x';

/**
 * Probe order from the engine design: the first signature that is present
 * wins. A revert with data still means the function exists.
 */
export const MINT_CANDIDATES: readonly MintCandidate[] = [
  {
    id: 'mintPublic(uint256)',
    abi: [
      {
        type: 'function',
        name: 'mintPublic',
        stateMutability: 'payable',
        inputs: [{ name: 'quantity', type: 'uint256' }],
        outputs: [],
      },
    ],
    args: (quantity) => [quantity],
  },
  {
    id: 'publicMint(uint256)',
    abi: [
      {
        type: 'function',
        name: 'publicMint',
        stateMutability: 'payable',
        inputs: [{ name: 'quantity', type: 'uint256' }],
        outputs: [],
      },
    ],
    args: (quantity) => [quantity],
  },
  {
    id: 'mint(uint256)',
    abi: [
      {
        type: 'function',
        name: 'mint',
        stateMutability: 'payable',
        inputs: [{ name: 'quantity', type: 'uint256' }],
        outputs: [],
      },
    ],
    args: (quantity) => [quantity],
  },
  {
    id: 'claim(uint256)',
    abi: [
      {
        type: 'function',
        name: 'claim',
        stateMutability: 'payable',
        inputs: [{ name: 'quantity', type: 'uint256' }],
        outputs: [],
      },
    ],
    args: (quantity) => [quantity],
  },
  {
    id: 'mint(address,uint256)',
    abi: [
      {
        type: 'function',
        name: 'mint',
        stateMutability: 'payable',
        inputs: [
          { name: 'to', type: 'address' },
          { name: 'quantity', type: 'uint256' },
        ],
        outputs: [],
      },
    ],
    args: (quantity, wallet) => [wallet ?? ZERO_ADDRESS, quantity],
  },
  {
    id: 'claim(address,uint256)',
    abi: [
      {
        type: 'function',
        name: 'claim',
        stateMutability: 'payable',
        inputs: [
          { name: 'to', type: 'address' },
          { name: 'quantity', type: 'uint256' },
        ],
        outputs: [],
      },
    ],
    args: (quantity, wallet) => [wallet ?? ZERO_ADDRESS, quantity],
  },
  {
    id: 'mint(address,uint256,uint256,bytes)',
    abi: [
      {
        type: 'function',
        name: 'mint',
        stateMutability: 'payable',
        inputs: [
          { name: 'to', type: 'address' },
          { name: 'quantity', type: 'uint256' },
          { name: 'tokenId', type: 'uint256' },
          { name: 'data', type: 'bytes' },
        ],
        outputs: [],
      },
    ],
    args: (quantity, wallet) => [wallet ?? ZERO_ADDRESS, quantity, 0n, ZERO_BYTES],
  },
  {
    id: 'mint()',
    abi: [
      {
        type: 'function',
        name: 'mint',
        stateMutability: 'payable',
        inputs: [],
        outputs: [],
      },
    ],
    args: () => [],
  },
] as const;

export const PRICE_FUNCTIONS = ['mintPrice', 'price', 'cost', 'PRICE'] as const;

export const PRICE_ABI = PRICE_FUNCTIONS.map((name) => ({
  type: 'function' as const,
  name,
  stateMutability: 'view' as const,
  inputs: [],
  outputs: [{ name: 'price', type: 'uint256' as const }],
}));

export const MAX_SUPPLY_FUNCTIONS = ['maxSupply', 'MAX_SUPPLY'] as const;

export const MAX_SUPPLY_ABI = MAX_SUPPLY_FUNCTIONS.map((name) => ({
  type: 'function' as const,
  name,
  stateMutability: 'view' as const,
  inputs: [],
  outputs: [{ name: 'maxSupply', type: 'uint256' as const }],
}));
