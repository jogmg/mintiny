/**
 * SeaDrop v1 is deployed at the same address on every chain OpenSea supports.
 * See https://github.com/ProjectOpenSea/seadrop/blob/main/docs/Deployments.md
 */
export const SEADROP_STANDARD_ADDRESS = '0x00005EA00Ac477B1030CE78506496e8C2dE24bf5' as const;

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;
export const ZERO_MERKLE_ROOT =
  '0x0000000000000000000000000000000000000000000000000000000000000000' as const;

export const SEADROP_ABI = [
  {
    type: 'function',
    name: 'getPublicDrop',
    stateMutability: 'view',
    inputs: [{ name: 'nftContract', type: 'address' }],
    outputs: [
      { name: 'mintPrice', type: 'uint80' },
      { name: 'startTime', type: 'uint48' },
      { name: 'endTime', type: 'uint48' },
      { name: 'maxTotalMintableByWallet', type: 'uint16' },
      { name: 'feeBps', type: 'uint16' },
      { name: 'restrictFeeRecipients', type: 'bool' },
    ],
  },
  {
    type: 'function',
    name: 'getAllowListMerkleRoot',
    stateMutability: 'view',
    inputs: [{ name: 'nftContract', type: 'address' }],
    outputs: [{ name: 'merkleRoot', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'getSigners',
    stateMutability: 'view',
    inputs: [{ name: 'nftContract', type: 'address' }],
    outputs: [{ name: 'signers', type: 'address[]' }],
  },
  {
    type: 'function',
    name: 'getTokenGatedAllowedTokens',
    stateMutability: 'view',
    inputs: [{ name: 'nftContract', type: 'address' }],
    outputs: [{ name: 'allowedTokens', type: 'address[]' }],
  },
  {
    type: 'function',
    name: 'getCreatorPayoutAddress',
    stateMutability: 'view',
    inputs: [{ name: 'nftContract', type: 'address' }],
    outputs: [{ name: 'payoutAddress', type: 'address' }],
  },
  {
    type: 'function',
    name: 'getAllowedFeeRecipients',
    stateMutability: 'view',
    inputs: [{ name: 'nftContract', type: 'address' }],
    outputs: [{ name: 'feeRecipients', type: 'address[]' }],
  },
] as const;

export const SEADROP_NFT_ABI = [
  {
    type: 'function',
    name: 'getMintStats',
    stateMutability: 'view',
    inputs: [{ name: 'minter', type: 'address' }],
    outputs: [
      { name: 'minterNumMinted', type: 'uint256' },
      { name: 'currentTotalSupply', type: 'uint256' },
      { name: 'maxSupply', type: 'uint256' },
    ],
  },
] as const;

export const SEADROP_MINT_ABI = [
  {
    type: 'function',
    name: 'mintPublic',
    stateMutability: 'payable',
    inputs: [
      { name: 'nftContract', type: 'address' },
      { name: 'feeRecipient', type: 'address' },
      { name: 'minterIfNotPayer', type: 'address' },
      { name: 'quantity', type: 'uint256' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'mintAllowList',
    stateMutability: 'payable',
    inputs: [
      { name: 'nftContract', type: 'address' },
      { name: 'feeRecipient', type: 'address' },
      { name: 'minterIfNotPayer', type: 'address' },
      { name: 'quantity', type: 'uint256' },
      {
        name: 'mintParams',
        type: 'tuple',
        components: [
          { name: 'mintPrice', type: 'uint256' },
          { name: 'maxTotalMintableByWallet', type: 'uint256' },
          { name: 'startTime', type: 'uint256' },
          { name: 'endTime', type: 'uint256' },
          { name: 'dropStageIndex', type: 'uint256' },
          { name: 'maxTokenSupplyForStage', type: 'uint256' },
          { name: 'feeBps', type: 'uint256' },
          { name: 'restrictFeeRecipients', type: 'bool' },
        ],
      },
      { name: 'proof', type: 'bytes32[]' },
    ],
    outputs: [],
  },
] as const;

export { ERC721_METADATA_ABI } from '../common-abi';
