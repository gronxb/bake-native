#if canImport(UIKit)
import CoreGraphics
import UIKit

@MainActor
internal final class BakeListCollectionLayout: UICollectionViewLayout {
  weak var list: BakeCollectionList?
  var pendingContentOffsetAdjustment: CGPoint = .zero
  var pendingTargetContentOffset: CGPoint?

  override var collectionViewContentSize: CGSize {
    guard let list else { return .zero }
    return list.computedContentSize()
  }

  override func prepare() {
    super.prepare()
    list?.syncMetricsViewportIfNeeded()
    list?.chooseEmptyRows()
  }

  override func invalidateLayout(with context: UICollectionViewLayoutInvalidationContext) {
    if pendingContentOffsetAdjustment != .zero {
      context.contentOffsetAdjustment = pendingContentOffsetAdjustment
      pendingContentOffsetAdjustment = .zero
    }
    super.invalidateLayout(with: context)
  }

  override func targetContentOffset(forProposedContentOffset proposedContentOffset: CGPoint) -> CGPoint {
    if let target = pendingTargetContentOffset {
      return target
    }
    return super.targetContentOffset(forProposedContentOffset: proposedContentOffset)
  }

  override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
    guard let list else { return [] }
    var attrs: [UICollectionViewLayoutAttributes] = []
    list.forEachCell(in: rect) { attrs.append(attributes(of: $0, in: list)) }
    return attrs
  }

  private func attributes(of row: Int, in list: BakeCollectionList) -> UICollectionViewLayoutAttributes {
    let attr = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: row, section: 0))
    attr.frame = list.metrics.cellFrame(at: row)
    attr.zIndex = list.metrics.cellIndex(at: row)
    return attr
  }

  override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
    guard let list, indexPath.section == 0 else { return nil }
    let count = list.collectionView(list, numberOfItemsInSection: 0)
    guard indexPath.item >= 0 && indexPath.item < count else { return nil }
    return attributes(of: indexPath.item, in: list)
  }

  override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool {
    guard let cv = collectionView else { return false }
    return cv.bounds.size != newBounds.size
  }
}
#endif
