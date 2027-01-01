#!/bin/bash
# Counts the calls from Swift to Rust through the document, and the views that the page's own code reads the frame of.
set -euo pipefail
d=native/uikit/Sources
perl -0pi -e 's/(  func use<T>\(_ work: \(OpaquePointer\) throws -> T\) rethrows -> T \{\n    uses \+= 1\n)/$1    BakeCallCount.calls += 1\n/' $d/BakeDocument.swift
printf '\n@MainActor\nenum BakeCallCount {\n  static var calls = 0\n  static var reads = 0\n}\n' >> $d/BakeDocument.swift
perl -pi -e 's/^(\s*)(for sub in (?:pageContentView|rawView)\.subviews \{)$/$1$2\n$1  BakeCallCount.reads += 1/' $d/BakeRootLayoutAndViewport.swift $d/BakeUIKitHostMount.swift
grep -q 'BakeCallCount.calls += 1' $d/BakeDocument.swift
echo "counted reads in $(grep -c 'BakeCallCount.reads' $d/BakeRootLayoutAndViewport.swift || true) + $(grep -c 'BakeCallCount.reads' $d/BakeUIKitHostMount.swift || true) loops"
