import { createConfig, fallback, http, injected } from 'wagmi';
import { CHAINS, resolveRpcUrls, type ChainKey } from '@mintiny/chains';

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

function transportFor(key: ChainKey) {
  const urls = resolveRpcUrls(key);
  return urls.length > 1
    ? fallback(
        urls.map((url) => http(url)),
        { retryCount: 1, retryDelay: 200 },
      )
    : http(urls[0]);
}

export const wagmiConfig = createConfig({
  chains,
  connectors: [injected()],
  ssr: true,
  transports: {
    [CHAINS.ethereum.id]: transportFor('ethereum'),
    [CHAINS.base.id]: transportFor('base'),
    [CHAINS.polygon.id]: transportFor('polygon'),
    [CHAINS.arbitrum.id]: transportFor('arbitrum'),
    [CHAINS.optimism.id]: transportFor('optimism'),
    [CHAINS.zora.id]: transportFor('zora'),
    [CHAINS.bsc.id]: transportFor('bsc'),
    [CHAINS.avalanche.id]: transportFor('avalanche'),
    [CHAINS.bera.id]: transportFor('bera'),
    [CHAINS.ink.id]: transportFor('ink'),
    [CHAINS.robinhood.id]: transportFor('robinhood'),
    [CHAINS.arc.id]: transportFor('arc'),
  },
});

export const supportedChains = chains.map(({ id, name }) => ({ id, name }));
