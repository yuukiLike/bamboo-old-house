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
  // Older builds never expose a texture stage. A degraded result is terminal
  // too, so the collector can record the failure without waiting for timeout.
  isDetailSettled: () => {
    const state = window.__BAMBOO_TEXTURES__;
    return state
      ? state.status !== 'loading'
      : !window.__BAMBOO_DETAILS__?.packs?.length;
  },
  readMetadata: () => {
    const state = window.__BAMBOO_TEXTURES__;
    const packs = window.__BAMBOO_DETAILS__?.packs;
    return {
      build: window.__BAMBOO__?.build,
      quality: window.__BAMBOO__?.quality,
      ...(state && {
        textures: {
          status: state.status,
          total: state.total,
          loaded: state.loaded,
          failed: state.failed,
          fullMs: state.fullMs,
          urls: packs?.map((pack) => pack.url) ?? [],
        },
      }),
    };
  },
};

export default adapter;
