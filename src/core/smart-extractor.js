/**
 * Backwards-compatible barrel facade re-exporting Universal Smart Extractor modules.
 * Each responsibility now lives in its own focused SRP module.
 */
export {
  CHAPTER_HINT_RX,
  CTA_TEXT_RX,
  EXCLUDED_CONTAINER_SELECTOR,
  NEXT_CHAPTER_EXACT_RX,
  NEXT_CHAPTER_PREFIX_RX,
  PREV_CHAPTER_RX,
  TAXONOMY_PATH_RX,
  TAXONOMY_QUERY_KEY_RX,
  URL_HINT_RX,
  computeUrlTemplate,
  isGenreOrTagCluster,
  isMenuLikeLinkCluster,
  isRelatedOrRecommendedContainer,
  isRelatedSeriesCardCluster,
  isTaxonomyUrl,
  scoreUrlTemplateCoherence
} from './smart-url-heuristics.js';
export {
  detectHiddenChapterTab,
  extractJsonLdItemList,
  extractRssFeedLinks,
  extractSelectChapters,
  parseRssAtomFeed
} from './smart-structured-sources.js';
export {
  computeRelativeDomSignature,
  detectNonLinkChapterRows,
  findAnchorByUrl,
  findLowestCommonAncestor,
  generateNumericUrlRange,
  inferChaptersFromNonLinkRowsAndSeed,
  inferChaptersFromSeed
} from './smart-seed-inference.js';
export { discoverListCandidates } from './smart-list-discovery.js';
export {
  findNextChapterCandidate,
  findPrevChapterUrl,
  verifyNextChapterCandidate
} from './smart-navigation.js';
export {
  detectRepeatedChapterBoilerplate,
  findSmartContentRoot
} from './smart-content.js';
