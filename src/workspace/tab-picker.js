/**
 * Backwards-compatible barrel facade for Merge Open Tabs modal and Visual Selector Picker.
 */
export {
  applyMergedTabsSelection,
  getMergeCandidates,
  handleMergeOpenTabs,
  queryMergeableTabs,
  renderMergeTabsList,
  setMergeCandidates
} from './merge-tabs-ui.js';
export {
  handleStartSelectorPicker,
  injectWebPullBookPicker,
  registerPickerMessageListener
} from './visual-picker.js';
