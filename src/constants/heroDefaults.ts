import type {HeroPlaceholder} from '../schemas/library';

export interface BundledPosterMeta {
  index: number;
  title: string;
  placeholder: HeroPlaceholder;
}

/**
 * Placeholder colors and inline blurred WebP LQIPs for the 6 bundled
 * Studio Posters served from `/public/hero-defaults/studio-poster-{0..5}-*.webp`.
 * Populated and verified by `scripts/generate-hero-assets.mjs`.
 */
export const BUNDLED_STUDIO_POSTERS: readonly BundledPosterMeta[] = [
  {
    index: 0,
    title: 'Archival Reading Lamp & Open Folio',
    placeholder: {
      color: '#a97d60',
      lqip: 'data:image/webp;base64,UklGRoQAAABXRUJQVlA4IHgAAACwBACdASogABIAPt1epkyopSOiMAgBEBuJYgB5AzAAMAR/HLG2DH2tb5RSlfQAAPz/UpJbxwDimfaYJWNpYPs6oeUs1Cfpht4jTzPngnWi+VYV++/jO49KS5y/peuzVv9QJtTWL3BhG/m0DKtGsLd6LLyj+fPkAAA=',
    },
  },
  {
    index: 1,
    title: 'Arched Library Window & Botanical Silhouette',
    placeholder: {
      color: '#9c6e52',
      lqip: 'data:image/webp;base64,UklGRpYAAABXRUJQVlA4IIoAAADQBACdASogABIAPt1ep0yopSOiMAgBEBuJaACdMwnCRu3unZR71h23y5OT6afKwAD+ufvoeVqdPyZ5XKnGyw7G9DLkHVPqVj6zy3ZG1GzrN1UeNrsiJdtFGR0Tr0/9mkPJROllWENJmWN0TtjpAPSo5EzYDxj93gjmcscTdbR64Ws+1sh4MQgAAAA=',
    },
  },
  {
    index: 2,
    title: 'Monolith Book Stack & Terracotta Sun',
    placeholder: {
      color: '#b38367',
      lqip: 'data:image/webp;base64,UklGRowAAABXRUJQVlA4IIAAAABQBACdASogABIAPt1cpkyopSOiMAgBEBuJZAC1GuiBURDiWcuncxTsSlQAAP6KGqhcovLEjDFa2o07RGrbs2UGJBQzvBl6qUm1r0iFP5m6D4KFvIlRp6DyUlV95ODvLljLqpLWSup9SWzKwjMHiE1t+ZV2/71RrJ3roNmVnAAAAA==',
    },
  },
  {
    index: 3,
    title: 'Celestial Astrolabe & Cartographer Horizon',
    placeholder: {
      color: '#9d745d',
      lqip: 'data:image/webp;base64,UklGRooAAABXRUJQVlA4IH4AAABwBACdASogABIAPt1gp0yopaOiMAgBEBuJZgC7ABddQtZ3Q8U+aSct7amtYADxm+u7ulU/xAV60bMivnKqnv0xNJXJHLKB/LAbp3ANf5PE2nr5f4yt0ofC9AFnfN75/InuxY+5cgkvlKzQp99/sPj0ZBjp1wRuDhchzJcwAAA=',
    },
  },
  {
    index: 4,
    title: 'Mezzanine Ladder & Paper Geometry',
    placeholder: {
      color: '#8e644b',
      lqip: 'data:image/webp;base64,UklGRpIAAABXRUJQVlA4IIYAAADQAwCdASogABIAPt1kqU+opaOiKAqpEBuJYgAAJl4NrDZvi8ken5AA/uxD8Rt0rhDRHEQu9keCw7Bx9dYo69efAR3+2Q7LfFf6jQtmr124wKJb+DTRFGRJGhhlXOMPyWyllHMosT1ru/yTLK1zDMvBP/HF2yEGVNOYu/A/UO5FvkxCGjAAAA==',
    },
  },
  {
    index: 5,
    title: 'Open Spread & Forest Bookmark Ribbon',
    placeholder: {
      color: '#996c56',
      lqip: 'data:image/webp;base64,UklGRqYAAABXRUJQVlA4IJoAAACwBACdASogABIAPtVaoUyoJSMiMAwBABqJYgCxHy/DPLAYgGIzFQ/x08fK7eAAAP7qEujk/qSOi5yaJ3Uj3c5s7XpTjXP7zb74OOlrXVyvSDef+bwFIop6S2apFK6bUM9pUcXZNuOPzMVDurHlYXFZ+QpHrGwqWzvZAHotPGcj73zmOEOmhn+kYm+v2qKam6bwmmTbOFgbQAAA',
    },
  },
];
