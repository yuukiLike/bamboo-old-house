import assets from '../../../src/components/scene/model-assets.json' with { type: 'json' };
import bamboo from './bamboo.cjs';

const adapter = {
  id: 'bamboo',
  assets: {
    ...assets,
    modelPath:
      /^\/models\/(?:immutable\/[a-zA-Z0-9_-]+\/)?([^/]+?)(?:\.(?<part>\d+)of(?<total>\d+))?(?:\.gz)?$/,
  },
  controlsSelector:
    '.experience[data-entering="false"]:not(.is-static) .yard-toggle:not(:disabled)',
  posterSelector: '.fallback-view',
  isReady: bamboo.isReady,
  readMetadata: () => ({
    build: window.__BAMBOO__?.build,
    quality: window.__BAMBOO__?.quality,
  }),
};

export default adapter;
