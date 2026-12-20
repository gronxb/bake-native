import { packageCommand, packageManagers, type PackageManager } from '@/lib/package-manager';
import bash from '@shikijs/langs/bash';
import kotlin from '@shikijs/langs/kotlin';
import swift from '@shikijs/langs/swift';
import tsx from '@shikijs/langs/tsx';
import githubDark from '@shikijs/themes/github-dark-default';
import githubLight from '@shikijs/themes/github-light-default';
import { transformerNotationDiff } from '@shikijs/transformers';
import { createHighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { Link } from '@/components/prefetch-link';
import { ArrowDown, ArrowRight, Bot, Zap } from 'lucide-react';
import { FrameworkLogo } from '@/components/framework-logo';
import { BrownfieldShowcase } from '@/components/landing/brownfield-showcase';
import { CounterDemos } from '@/components/landing/counter-demos';
import { DemoFrame } from '@/components/landing/demo-frame';
import { HeroInstallDock } from '@/components/landing/hero-install-dock';
import { LaunchReplay } from '@/components/landing/launch-replay';
import { NativeOwnershipShowcase } from '@/components/landing/native-ownership-showcase';
import { NorrowDemos } from '@/components/norrow-demos';
import { TeaserVideo } from '@/components/teaser-video';
import { landingBenchmarks } from '@/lib/landing-benchmarks';
import { gitConfig, siteDescription, siteUrl } from '@/lib/shared';
import './landing.css';

const githubUrl = `https://github.com/${gitConfig.user}/${gitConfig.repo}`;

const startupStages = [
  {
    step: '01 — Build',
    artifact: 'frame.baked',
    title: 'Bake the first screen',
    body: 'Save the view tree and CSS at build time.',
    nodeTag: 'View · Text · Pressable',
    state: 'build',
  },
  {
    step: '02 — Display',
    artifact: 'Native views',
    title: 'Paint before JS',
    body: 'The device lays out native views before Hermes starts.',
    nodeTag: 'UIView · Android View',
    state: 'display',
  },
  {
    step: '03 — Connect',
    artifact: 'JavaScript',
    title: 'Adopt in place',
    body: 'Hermes attaches event handlers to matching views.',
    nodeTag: 'Same native handles',
    state: 'connect',
  },
] as const;

const heroReactSource = `import { useState } from 'react';
import { Pressable, Text, View } from '@bake-native/react';

export function OrderBar() {
  const [n, setN] = useState(1);
  return (
    <View className="flex items-center gap-3">
      <Text>{n} × Pack · \${n * 24}</Text>
      <Pressable onPress={() => setN(n + 1)}>
        <Text>Add</Text>
      </Pressable>
    </View>
  );
}`;

const heroOctaneSource = `import { useState } from 'octane';
import { Pressable, Text, View } from '@bake-native/octane';

export function OrderBar() @{
  const [n, setN] = useState(1);

  <View class="flex items-center gap-3">
    <Text>{n + ' × Pack · $' + n * 24}</Text>
    <Pressable onPress={() => setN(n + 1)}>
      <Text>Add</Text>
    </Pressable>
  </View>
}`;

const uikitMountSource = `import BakeNativeKit
import UIKit

final class OrderViewController: UIViewController {
  private let card = BakeNativeRootView() // [!code ++]

  override func viewDidLoad() {
    super.viewDidLoad()
    card.fitsContent = true
    card.registerModule("OrderScreen") { [weak self] method, args in // [!code ++]
      if method == "setTip" { self?.applyTip(args) }
      return nil
    }
    view.addSubview(card) // [!code ++]
    if let dir = Bundle.main.url(forResource: "ios", withExtension: nil) {
      card.loadBundle(at: dir, initialSize: view.bounds.size) // [!code ++]
    }
  }
}`;

const swiftuiMountSource = `import BakeNativeKit
import SwiftUI

struct DeliveryRow: View {
  let bundleDir: URL
  @State private var height: CGFloat = 240

  var body: some View {
    List {
      Text("Native order summary")
      // App-owned wrapper around BakeNativeRootView.
      BakeNativeRootSurface(bundleDir: bundleDir, variant: "delivery", measuredHeight: $height) { root in // [!code ++]
        root.fitsContent = true // [!code ++]
      }
      .frame(height: max(120, height)) // [!code ++]
    }
  }
}`;

const composeMountSource = `import com.bakenative.BakeNativeRootView

@Composable
fun DeliveryCard(bundleDir: String) {
  var heightDp by remember { mutableFloatStateOf(240f) }
  val root = remember {
    BakeNativeRootView(context).apply { // [!code ++]
      bundleAssetPrefix = bundleDir // [!code ++]
      fitsContent = true
      onContentHeight = { h -> post { heightDp = h.coerceAtLeast(120f) } }
    }
  }
  AndroidView(factory = { root }, modifier = Modifier.fillMaxWidth().height(heightDp.dp)) // [!code ++]
}`;

const microNativeSource = `# Build and check a feature before release
npx bake build --target web,ios,android --json
npx bake package host-check checkout.aar delivery-card.aar
npx bake release check dist/ios --against BakeNativePackage.json`;

const addRegistryCliSource = `# Add the haptics module to your app
npx bake add haptics # [!code ++]

# Install a version from a configured team registry
npx bake add acme/haptics@1.0.0`;

const registryConfigLineSource = `// bake.config.ts
registries: { acme: 'https://modules.example.com/r' }`;

const scanCheckoutSource = `import { Pressable, Text, View } from '@bake-native/react';
import { Haptics } from '../native/haptics/Haptics.native'; // [!code ++]
import { BarcodeScanner } from '../native/views/generated/BarcodeScanner'; // [!code ++]

export function ScanCheckout({ onCode }: { onCode: (v: string) => void }) {
  function handleScan(code: string) {
    Haptics.notification('success'); // [!code ++]
    onCode(code);
  }
  return (
    <View className="grid gap-3">
      <BarcodeScanner // [!code ++]
        className="aspect-video rounded-xl"
        active
        onScan={(e) => handleScan(e.value)}
      />
      <Pressable onPress={() => Haptics.impact('light')}> {/* [!code ++] */}
        <Text>Tap feedback</Text>
      </Pressable>
    </View>
  );
}`;

const benchmarkCards = landingBenchmarks.cards;

const footer = [
  {
    title: 'Start',
    links: [
      { href: '/docs', label: 'Introduction' },
      { href: '/docs/installation', label: 'Installation' },
      { href: '/docs/quick-start', label: 'Quick start' },
      { href: '/docs/guides/brownfield', label: 'Embed a screen' },
      { href: '/docs/guides/native-modules', label: 'Custom modules and views' },
      { href: '/docs/guides/agents', label: 'AI agents' },
      { href: '/llms.txt', label: '/llms.txt' },
    ],
  },
  {
    title: 'Architecture',
    links: [
      { href: '/docs/concepts/instant-first-frame', label: 'AOT snapshots' },
      { href: '/docs/concepts/micro-native', label: 'Micro-native' },
      { href: '/docs/modules/views', label: 'Native views' },
      { href: '/docs/modules/registry', label: 'Module registry' },
      { href: '/playground', label: 'Bake Inspector' },
      { href: '/docs/reference/cli', label: 'CLI' },
    ],
  },
  {
    title: 'Project',
    links: [
      { href: githubUrl, label: 'GitHub' },
      { href: '/docs/concepts/comparison', label: 'Benchmarks' },
      { href: '/docs/guides/react-native', label: 'RN migration' },
      { href: 'https://github.com/octanejs/octane', label: 'Octane' },
    ],
  },
] as const;

const landingHighlighter = createHighlighterCore({
  engine: createJavaScriptRegexEngine(),
  langs: [tsx, bash, swift, kotlin],
  themes: [githubLight, githubDark],
});

export default async function HomePage() {
  const highlighter = await landingHighlighter;
  function highlight(source: string, lang: 'tsx' | 'bash' | 'swift' | 'kotlin') {
    return highlighter.codeToHtml(source.replace(/^'use client';\s*/, '').trimEnd(), {
      lang,
      themes: { light: 'github-light-default', dark: 'github-dark-default' },
      defaultColor: false,
      transformers: [transformerNotationDiff({ matchAlgorithm: 'v3', classLineAdd: 'lp-code-hl' })],
    });
  }

  function terminal(source: string) {
    return Object.fromEntries(
      packageManagers.map((manager) => [manager, highlight(packageCommand(source, manager), 'bash')]),
    ) as Record<PackageManager, string>;
  }

  const brownfieldSnippets = [
    { id: 'uikit', label: 'UIKit', filename: 'OrderViewController.swift', html: highlight(uikitMountSource, 'swift') },
    { id: 'swiftui', label: 'SwiftUI', filename: 'DeliveryRow.swift', html: highlight(swiftuiMountSource, 'swift') },
    { id: 'compose', label: 'Compose', filename: 'DeliveryCard.kt', html: highlight(composeMountSource, 'kotlin') },
    { id: 'micro', label: 'Micro-Native', filename: 'release.sh', html: terminal(microNativeSource) },
  ] as const;

  const ownershipCode = {
    addCliHtml: terminal(addRegistryCliSource),
    registryConfigHtml: highlight(registryConfigLineSource, 'tsx'),
    usageTsxHtml: highlight(scanCheckoutSource, 'tsx'),
  };

  return (
    <main className="lp" data-styleseed-recipe="developer-platform">
      <title>BakeNative — One React or Octane codebase for five platforms</title>
      <meta name="description" content={siteDescription} />
      <link rel="canonical" href={siteUrl + '/'} />
      <meta property="og:url" content={siteUrl + '/'} />
      <meta property="og:title" content="BakeNative — One React or Octane codebase for five platforms" />
      <meta property="og:description" content={siteDescription} />
      <meta property="og:image" content={siteUrl + '/og-image.png'} />

      {/* HERO */}
      <section className="lp-hero">
        <div className="lp-hero-bg" aria-hidden="true" />
        <div className="lp-container lp-hero-center">
          <a className="lp-first-frame" href="#mobile-startup">
            <Zap size={15} fill="currentColor" aria-hidden="true" />
            First frame before JS on mobile
            <ArrowDown size={14} aria-hidden="true" />
          </a>
          <h1 className="lp-display">
            <span>One codebase.</span> <span className="lp-display-accent-inline">Five platforms.</span>
          </h1>
          <p className="lp-lead">Build for iOS, Android, macOS, Windows and the web with React or Octane.</p>
          <HeroInstallDock githubUrl={githubUrl} />
        </div>

        {/* REAL HARDWARE PROOF */}
        <div className="lp-container lp-hero-stage" id="lp-norrow">
          <NorrowDemos variant="hero" />
        </div>

        {/* 3-STAGE STARTUP EXPLANATION */}
        <div className="lp-container lp-startup-wrap" id="mobile-startup">
          <div className="lp-startup-head">
            <h2 className="lp-startup-title">How iOS and Android show the first frame</h2>
            <Link to="/docs/concepts/instant-first-frame" className="lp-link">
              Instant first frame →
            </Link>
          </div>
          <div className="lp-startup-grid">
            {startupStages.map((stage) => (
              <div key={stage.step} className="lp-startup-cell" data-stage={stage.state}>
                <div className="lp-startup-top">
                  <span className="lp-startup-step">{stage.step}</span>
                  <code className="lp-startup-artifact">{stage.artifact}</code>
                </div>
                <h3 className="lp-startup-name">{stage.title}</h3>
                <p className="lp-caption">{stage.body}</p>
                <div className="lp-startup-node">
                  <span className="lp-startup-dot" aria-hidden="true" />
                  <span>{stage.nodeTag}</span>
                </div>
              </div>
            ))}
          </div>
          <p className="lp-startup-footnote">
            <code>viewsCreatedOnAdopt = 0</code> when the live tree matches the baked screen.
          </p>
        </div>
      </section>

      {/* ONE CODEBASE + RENDERING ARCHITECTURE */}
      <section className="lp-section lp-section-divided" aria-labelledby="lp-platforms">
        <div className="lp-container">
          <div className="lp-section-head">
            <h2 id="lp-platforms" className="lp-h2">
              One component, two rendering paths
            </h2>
            <p className="lp-body">Share the same primitives and press handler across native views and the browser DOM.</p>
          </div>
          <div className="lp-write-grid">
            <CounterDemos code={[highlight(heroReactSource, 'tsx'), highlight(heroOctaneSource, 'tsx')]} />
            <div className="lp-card lp-video-card">
              <div className="lp-code-head lp-code-head-between">
                <span>Five targets · One codebase</span>
                <span className="lp-video-meta">macOS · Windows · Web · iOS · Android</span>
              </div>
              <div className="lp-video-card-body">
                <TeaserVideo video="platforms" />
              </div>
            </div>
          </div>

          <div className="lp-arch-card" aria-label="BakeNative rendering architecture">
            <div className="lp-arch-root">
              <span className="lp-arch-pill">React / Octane + Primitives &amp; CSS</span>
            </div>
            <div className="lp-arch-branches">
              <div className="lp-arch-branch lp-arch-branch-native">
                <div className="lp-arch-branch-head">
                  <span className="lp-arch-branch-tag">Native targets (4 platforms)</span>
                  <code className="lp-arch-engine">Hermes + Rust bake-core</code>
                </div>
                <p className="lp-caption">Rust handles CSS, layout and accessibility.</p>
                <div className="lp-arch-hosts">
                  <span>UIKit · iOS</span>
                  <span>Android Views</span>
                  <span>GPUI · macOS &amp; Windows</span>
                </div>
              </div>
              <div className="lp-arch-branch">
                <div className="lp-arch-branch-head">
                  <span className="lp-arch-branch-tag">Web target</span>
                  <code className="lp-arch-engine">Standard Vite build</code>
                </div>
                <p className="lp-caption">Vite builds a standard web bundle.</p>
                <div className="lp-arch-hosts">
                  <span>Browser DOM</span>
                </div>
              </div>
            </div>
            <div className="lp-arch-foot">
              <Link to="/docs/concepts/one-engine" className="lp-link">
                How rendering works →
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* BROWNFIELD */}
      <section className="lp-section lp-section-divided" aria-labelledby="lp-brownfield">
        <div className="lp-container">
          <div className="lp-section-head">
            <h2 id="lp-brownfield" className="lp-h2">
              Embed a screen in your app
            </h2>
            <p className="lp-body">Keep your navigation. Link with SwiftPM or Gradle.</p>
          </div>
          <BrownfieldShowcase snippets={brownfieldSnippets} />
        </div>
      </section>

      {/* AGENT-FIRST */}
      <section className="lp-section lp-section-divided" aria-labelledby="lp-agents">
        <div className="lp-container">
          <div className="lp-section-head">
            <h2 id="lp-agents" className="lp-h2">
              Native code you can edit
            </h2>
            <p className="lp-body">Install a module or build one from a TypeScript spec.</p>
            <div className="lp-hero-sublinks">
              <Link to="/docs/modules/registry" className="lp-link">
                Module registry →
              </Link>
              <Link to="/docs/guides/native-modules" className="lp-link">
                Custom modules and views →
              </Link>
              <Link to="/docs/modules/views" className="lp-link">
                Native views →
              </Link>
              <a href="/llms.txt" className="lp-link">
                /llms.txt →
              </a>
            </div>
          </div>
          <NativeOwnershipShowcase code={ownershipCode} />
        </div>
      </section>

      {/* LAUNCH REPLAY */}
      <section className="lp-section lp-section-divided" aria-labelledby="lp-launch">
        <div className="lp-container">
          <div className="lp-section-head">
            <h2 id="lp-launch" className="lp-h2">
              {landingBenchmarks.launchReplay.warm.firstContentMs.toFixed(1)} ms on screen. Zero views recreated.
            </h2>
            <p className="lp-body">Norrow cold launch on {landingBenchmarks.launchReplay.deviceLabel}, slowed 20×.</p>
          </div>
          <LaunchReplay />
        </div>
      </section>

      {/* BENCHMARKS */}
      <section className="lp-section lp-section-divided" aria-labelledby="lp-stats">
        <div className="lp-container">
          <div className="lp-section-head">
            <h2 id="lp-stats" className="lp-h2">
              Device benchmarks
            </h2>
            <p className="lp-body">
              Release builds on {landingBenchmarks.devicesSummary} (updated {landingBenchmarks.updatedAt}).{' '}
              <Link to="/docs/concepts/comparison" className="lp-link">
                Full report →
              </Link>
            </p>
          </div>

          <div className="lp-bench-grid">
            {benchmarkCards.map((card) => {
              const maxVal = Math.max(...card.rows.map((r) => r.value));
              return (
                <article key={card.id} className="lp-card lp-bench-card">
                  <div className="lp-bench-head">
                    <h3 className="lp-h3">{card.title}</h3>
                    <span className="lp-bench-sub">{card.sub}</span>
                  </div>
                  <div className="lp-bench-rows">
                    {card.rows.map((row) => (
                      <div key={row.id} className="lp-bench-row" data-highlight={row.highlight}>
                        <div className="lp-bench-label-line">
                          <span className="lp-bench-name">{row.name}</span>
                          <span className="lp-bench-val">{row.display}</span>
                        </div>
                        <div className="lp-bench-track" aria-hidden="true">
                          <div
                            className="lp-bench-bar"
                            style={{ width: `${Math.max(8, (row.value / maxVal) * 100)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* INSPECTOR */}
      <section className="lp-section lp-section-divided" id="lp-studio" aria-labelledby="lp-studio-title">
        <div className="lp-container">
          <div className="lp-section-head">
            <h2 id="lp-studio-title" className="lp-h2">
              Inspect any <code className="lp-code-inline">.baked</code> file.
            </h2>
            <p className="lp-body">Runs locally in your browser with WebAssembly.</p>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {[
              { id: 'norrow', title: 'Norrow Shop', desc: '108 nodes, CSS Grid, dark mode.' },
              { id: 'product-detail', title: 'Product Detail', desc: 'Skeleton first frame + ?title & ?image.' },
              { id: 'ios-swiftui', title: 'SwiftUI + Sheets', desc: 'NavigationStack, Forms, sheets.' },
            ].map((item) => (
              <Link
                key={item.id}
                to={`/playground?sample=${item.id}`}
                className="lp-card group flex flex-col justify-between gap-3 p-5 transition-colors hover:border-[var(--lp-accent)]"
              >
                <div className="space-y-1">
                  <h3 className="lp-h3">{item.title}</h3>
                  <p className="lp-caption">{item.desc}</p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--lp-accent)]">
                  Inspect snapshot
                  <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* LIVE GALLERY */}
      <section className="lp-section lp-section-divided" id="lp-try" aria-labelledby="lp-try-title">
        <div className="lp-container">
          <div className="lp-section-head">
            <h2 id="lp-try-title" className="lp-h2">
              Try the gallery
            </h2>
            <p className="lp-body">
              Transit board, todo list, and native controls.{' '}
              <Link to="/docs/guides/ui" className="lp-link">
                Native controls →
              </Link>
            </p>
          </div>
          <div className="lp-card lp-browser">
            <div className="lp-code-head">
              <FrameworkLogo framework="octane" />
              Octane gallery
            </div>
            <DemoFrame />
          </div>
        </div>
      </section>

      {/* CLOSING CTA */}
      <section className="lp-section" aria-labelledby="lp-cta">
        <div className="lp-container">
          <div className="lp-card lp-cta-band">
            <h2 id="lp-cta" className="lp-h2">
              Start with one screen
            </h2>
            <div className="lp-actions">
              <Link to="/docs/guides/brownfield" className="lp-btn lp-btn-primary">
                Brownfield guide
                <ArrowRight strokeWidth={1.75} aria-hidden="true" />
              </Link>
              <Link to="/docs/guides/agents" className="lp-btn lp-btn-secondary">
                <Bot size={15} strokeWidth={1.75} aria-hidden="true" />
                Agent setup
              </Link>
              <a href="/llms.txt" className="lp-btn lp-btn-secondary">
                /llms.txt
              </a>
            </div>
          </div>
        </div>
      </section>

      <footer className="lp-footer">
        <div className="lp-container lp-footer-grid">
          <div className="lp-footer-brand">
            <img
              src="/bakenative-logo.svg"
              alt="BakeNative"
              width={189}
              height={24}
              className="lp-footer-mark lp-logo-light"
            />
            <img
              src="/bakenative-logo-dark.svg"
              alt="BakeNative"
              width={189}
              height={24}
              className="lp-footer-mark lp-logo-dark"
            />
            <p className="lp-caption">React and Octane for mobile, desktop and web. Apache-2.0 License.</p>
          </div>
          {footer.map((col) => (
            <nav key={col.title} aria-label={col.title}>
              <h2>{col.title}</h2>
              <ul>
                {col.links.map((l) => (
                  <li key={l.href}>
                    {l.href.startsWith('/') && l.href !== '/llms.txt' ? (
                      <Link to={l.href} className="lp-link">
                        {l.label}
                      </Link>
                    ) : (
                      <a href={l.href} className="lp-link">
                        {l.label}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
      </footer>
    </main>
  );
}

export async function getConfig() {
  return {
    render: 'static',
  } as const;
}
