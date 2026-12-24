import CoreGraphics
import Foundation

// Every field of the keyboard's two optional results, one line for each input. A build with and one without optimization have
// to print the same.
@inline(never) func line(_ e: BakeKeyboardEventSpec?) -> String {
  guard let e else { return "nil" }
  return "\(e.state) \(e.height) \(e.targetHeight) \(e.progress) \(e.durationMs)"
}

@inline(never) func line(_ p: BakeKeyboardTransitionPlan?) -> String {
  guard let p else { return "nil" }
  return "showing=\(p.showing) | start=\(p.startHeight) | target=\(p.targetHeight) | ms=\(p.durationMs)"
    + " | end=\(line(p.interruptingEndEvent)) | will=\(line(p.willEvent)) | did=\(line(p.immediateDidEvent))"
}

@inline(never) func line(_ s: BakeKeyboardAnimationStep?) -> String {
  guard let s else { return "nil" }
  return "done=\(s.done) | fraction=\(s.fraction) | height=\(s.renderedHeight) | event=\(line(Optional(s.event)))"
}

// The inputs come from the command line's length, so the optimizer cannot compute the answers while it compiles.
let zero = CGFloat(CommandLine.arguments.count - 1)
let heights = [0, 0.3, 120, 291, 335.5].map { zero + $0 }
var count = 0
for inFlight in [false, true] {
  for now in heights {
    for aim in heights {
      for target in heights {
        for duration in [0, 0.005, 0.25] {
          count += 1
          print(line(BakeKeyboardAvoidanceLogic.planTransition(
            inFlight: inFlight, currentRenderedH: now, animTargetH: aim, targetH: target, duration: duration)))
        }
      }
    }
  }
}
for start in heights {
  for target in heights {
    for showing in [false, true] {
      for elapsed in [-0.1, 0, 0.1, 0.25, 0.4] {
        for duration in [0, 0.25] {
          for place in [nil, start, (start + target) / 2, target] as [CGFloat?] {
            count += 1
            print(line(BakeKeyboardAvoidanceLogic.computeAnimationStep(
              startH: start, targetH: target, showing: showing, elapsed: elapsed, duration: duration, presentationY: place,
              durationMs: duration * 1000)))
          }
        }
      }
    }
  }
}
print("WRONG none asked, \(count) inputs")
