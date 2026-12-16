import { createConfig, http, injected } from 'wagmi';
import { CHAINS } from '@mintiny/chains';

const chains = [
  CHAINS.ethereum,
  CHAINS.base,
  CHAINS.polygon,
  CHAINS.arbitrum,
  CHAINS.optimism,
  CHAINS.zora,
  CHAINS.bsc,
  CHAINS.avalanche,
  CHAINS.bera,
  CHAINS.ink,
  CHAINS.robinhood,
  CHAINS.arc,
] as const;

export const wagmiConfig = createConfig({
  chains,
  connectors: [injected()],
  ssr: true,
  transports: {
    [CHAINS.ethereum.id]: http(),
    [CHAINS.base.id]: http(),
    [CHAINS.polygon.id]: http(),
    [CHAINS.arbitrum.id]: http(),
    [CHAINS.optimism.id]: http(),
    [CHAINS.zora.id]: http(),
    [CHAINS.bsc.id]: http(),
    [CHAINS.avalanche.id]: http(),
    [CHAINS.bera.id]: http(),
    [CHAINS.ink.id]: http(),
    [CHAINS.robinhood.id]: http(),
    [CHAINS.arc.id]: http(),
  },
});

export const supportedChains = chains.map(({ id, name }) => ({ id, name }));
