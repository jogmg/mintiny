import { createConfig, http, injected } from 'wagmi';
import { arbitrum, base, mainnet, optimism, polygon } from 'wagmi/chains';

export const wagmiConfig = createConfig({
  chains: [mainnet, base, polygon, arbitrum, optimism],
  connectors: [injected()],
  ssr: true,
  transports: {
    [mainnet.id]: http(),
    [base.id]: http(),
    [polygon.id]: http(),
    [arbitrum.id]: http(),
    [optimism.id]: http(),
  },
});

export const supportedChains = [
  { id: mainnet.id, name: 'Ethereum' },
  { id: base.id, name: 'Base' },
  { id: polygon.id, name: 'Polygon' },
  { id: arbitrum.id, name: 'Arbitrum' },
  { id: optimism.id, name: 'Optimism' },
];
