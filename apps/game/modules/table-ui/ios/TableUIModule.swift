import ExpoModulesCore
import UIKit

public final class TableUIModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TableUI")
    View(TableUIView.self) {
      Events("onDivision")
      Prop("symbol") { (view, symbol: String) in
        view.setSymbol(symbol)
      }
      Prop("color") { (view, color: UIColor) in
        view.glyph.tintColor = color
      }
      Prop("observeLayout") { (view, observe: Bool) in
        view.observeLayout = observe
        view.setNeedsLayout()
      }
    }
  }
}

public final class TableUIView: ExpoView {
  let glyph = UIImageView()
  let onDivision = EventDispatcher()
  var observeLayout = false
  private var previous: CGRect = .zero

  func setSymbol(_ symbol: String) {
    if glyph.superview == nil {
      glyph.contentMode = .scaleAspectFit
      glyph.isAccessibilityElement = false
      addSubview(glyph)
    }
    glyph.image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(weight: .semibold))
    glyph.frame = bounds
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    if !observeLayout {
      glyph.frame = bounds
      return
    }
    // Query the attached view so UIKit invalidates layout when a fold changes,
    // even if the app window itself hasn't changed size.
    #if compiler(>=6.4)
    if #available(iOS 27.1, *) {
      let rect = reservedRegions(kind: .division).first?.frame.intersection(bounds) ?? .zero
      let frame = rect.isNull ? .zero : rect
      guard previous != frame else { return }
      previous = frame
      onDivision(["x": frame.minX, "y": frame.minY, "width": frame.width, "height": frame.height])
    }
    #endif
  }
}
