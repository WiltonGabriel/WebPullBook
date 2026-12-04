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
} from './url-heuristics.js';
export {
  detectHiddenChapterTab,
  extractJsonLdItemList,
  extractRssFeedLinks,
  extractSelectChapters,
  parseRssAtomFeed
} from './structured-sources.js';
export {
  computeRelativeDomSignature,
  detectNonLinkChapterRows,
  findAnchorByUrl,
  findLowestCommonAncestor,
  generateNumericUrlRange,
  inferChaptersFromNonLinkRowsAndSeed,
  inferChaptersFromSeed
} from './seed-inference.js';
export { discoverListCandidates } from './list-discovery.js';
export {
  findNextChapterCandidate,
  findPrevChapterUrl,
  verifyNextChapterCandidate
} from './navigation.js';
export {
  detectRepeatedChapterBoilerplate,
  findSmartContentRoot
} from './content.js';
