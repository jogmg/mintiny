export type StageStatus = 'upcoming' | 'live' | 'ended' | 'unknown';

export type AdapterCapability = 'verified' | 'best-effort' | 'experimental';

export interface Socials {
  website?: string;
  twitter?: string;
  discord?: string;
  telegram?: string;
}

export interface CollectionView {
  id: string;
  chain: string;
  contract: string;
  slug?: string;
  platform: string;
  name: string;
  description?: string;
  image?: string;
  banner?: string;
  verified: boolean;
  maxSupply?: string;
  totalSupply?: string;
  socials: Socials;
  deployer?: string;
  capability: AdapterCapability;
}

export interface StageView {
  id: string;
  index: number;
  type: string;
  label: string;
  startTime?: number;
  endTime?: number;
  priceWei: string;
  currency: { symbol: string; address?: string; decimals: number };
  maxPerWallet?: number;
  supply?: string;
  allowlistCount?: number;
  status: StageStatus;
}

export interface DropView {
  id: string;
  platform: string;
  platformRef?: string;
  capability: AdapterCapability;
  stages: StageView[];
}

export interface CollectionResponse {
  input: string;
  quantity: number;
  collection: CollectionView;
  drop: DropView;
  capability: AdapterCapability;
  degraded: boolean;
  cached: boolean;
}
