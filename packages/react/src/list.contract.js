// Re-export shared fail-closed <List> contract from @bake-native/core/host so
// @bake-native/react, @bake-native/octane, and their compilers enforce one identical contract.
export {
  LIST_FLAG_ALIGN_END,
  LIST_FLAG_DYNAMIC_HEIGHT,
  LIST_FLAG_INVERTED,
  LIST_FLAG_STICKY_BOTTOM,
  SHARED_LIST_PROPS,
  STICKY_BOTTOM_THRESHOLD,
  encodeListFlags,
  requiredListProps,
  usesTimelineScrollport,
  validateListProp,
  validateListProps,
} from '@bake-native/core/host';
