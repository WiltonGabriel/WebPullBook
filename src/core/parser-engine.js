/**
 * Backwards-compatible barrel facade re-exporting core parser engine modules.
 * Each responsibility now lives in its own focused SRP module.
 */
export { DEFAULT_EPUB_CSS, buildEpubStylesheet } from './packaging/epub-css.js';
export {
  FOLDER_LAYOUT_TEMPLATES,
  buildOutputPath,
  cleanChapterDisplayTitle,
  detectPuaObfuscation,
  ensureAscendingChapterOrder,
  extractCleanSynopsis,
  extractVolumeLabel,
  extractVolumeNumber,
  normalizeAuthorName,
  normalizeFullwidthDigits,
  normalizeSpaces,
  normalizeUrl,
  resolveSafeHttpUrl,
  sanitizeFilename,
  sanitizePathSegment,
  stripSynopsisDisclaimer,
  toHighResCoverUrl
} from './text-utils.js';
export {
  PageDomCache,
  TabRenderPool,
  assertSafeHttpUrl,
  canUseTabScripting,
  clearSpaDomainCircuit,
  decodeHtmlBytes,
  fetchDocumentWithOptions,
  fetchHtmlDocument,
  fetchRenderedTabDocument,
  fetchWithRetry,
  isAntiBotChallengeDocument,
  isBrowserTranslatedDocument,
  isRateLimitDocument,
  isSpaDomainCircuitOpen,
  readOpenTabDocument,
  sleep,
  tripSpaDomainCircuit,
  waitForTabComplete
} from './network/net-fetcher.js';
export { AdaptiveRateLimiter } from './network/rate-limiter.js';
export {
  BaseParser,
  applyCustomTextReplacements,
  applyCustomTextStripPatterns,
  downloadAndParseChapter,
  parseTextReplacements
} from './parser/base-parser.js';
export {
  NON_CHAPTER_ACTION_PATH_RX,
  NON_CHAPTER_FILE_EXT_RX,
  extractChaptersFromSameOriginApi,
  extractChaptersWithDeclarativeRule,
  extractMetadataWithDeclarativeRule,
  isSecondaryActionUrl,
  normalizeDomSteps,
  normalizeSameOriginApiConfig,
  resolveCustomContentRoot,
  serializeSurgicalHtmlSnippet
} from './parser/declarative-rule.js';
export {
  extractJsonArraySlice,
  extractUniqueTexts,
  extractWindowJsonArray,
  isDescendantOf,
  isLoadingPlaceholderText,
  resolveAbsoluteUrl
} from './parser/parser-helpers.js';
export { buildReadableSelector, generateCssSelector } from './parser/selector-utils.js';
export {
  buildVolumeDividerXhtml,
  detectFrontMatterChapterKind,
  shouldUseVolumeGroups
} from './packaging/epub-templates.js';
export { readImageDimensions } from './packaging/image-processor.js';
export {
  FIXED_LAYOUT_CSS,
  WEBTOON_STRIP_CSS,
  buildComicInfoXml,
  buildFixedLayoutPageXhtml,
  detectComicChaptersProfile,
  filterComicImagesWithFallback,
  isDecorativeOrNoiseImageUrl,
  isLikelyComicPageSize,
  resolveEffectiveComicLayout
} from './packaging/comic-helpers.js';
export {
  computeUrlTemplate,
  detectHiddenChapterTab,
  detectNonLinkChapterRows,
  detectRepeatedChapterBoilerplate,
  discoverListCandidates,
  extractJsonLdItemList,
  extractRssFeedLinks,
  extractSelectChapters,
  findLowestCommonAncestor,
  findNextChapterCandidate,
  findPrevChapterUrl,
  findSmartContentRoot,
  generateNumericUrlRange,
  inferChaptersFromNonLinkRowsAndSeed,
  inferChaptersFromSeed,
  isGenreOrTagCluster,
  isMenuLikeLinkCluster,
  isRelatedOrRecommendedContainer,
  isRelatedSeriesCardCluster,
  isTaxonomyUrl,
  parseRssAtomFeed,
  scoreUrlTemplateCoherence,
  verifyNextChapterCandidate
} from './smart/smart-extractor.js';
export {
  extractChapterIllustrations,
  sanitizeIllustrationUrl
} from './cache-store.js';
export {
  AI_PROVIDERS,
  analyzePageWithAi,
  assertSafeAiEndpointUrl,
  buildAiDomDigest,
  executeAiToolCall,
  formatAiDigestForClipboard,
  listAiProviderModels,
  testAiProviderConnection,
  validateAiExtractionPlan
} from './ai/ai-analyzer.js';
