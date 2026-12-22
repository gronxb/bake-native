'use client';

import { PackageCommand, usePackageManager } from './package-command';
import { packageCommand, type PackageManager } from '@/lib/package-manager';
import { ChevronDown, ChevronRight, FileCode2, Terminal } from 'lucide-react';
import { Link } from '@/components/prefetch-link';

export interface OwnershipFlowCode {
  addCliHtml: Record<PackageManager, string>;
  registryConfigHtml: string;
  usageTsxHtml: string;
}

export function NativeOwnershipShowcase({ code }: { code: OwnershipFlowCode }) {
  const manager = usePackageManager();

  return (
    <ol className="lp-flow-list" aria-label="Three-step native source ownership workflow">
      {/* STEP 01 — ADD */}
      <li className="lp-card lp-flow-step">
        <div className="lp-flow-copy">
          <div className="lp-flow-kicker">
            <span className="lp-flow-num lp-flow-num-accent">01</span>
            <span className="lp-flow-label">Add</span>
          </div>
          <h3 className="lp-flow-title">Add a module to your app</h3>
          <p className="lp-caption">
            Install a module from the registry or create your own. Edit its Swift, Kotlin and web files in your
            project’s <code>native/</code> folder.
          </p>

          <PackageCommand command="npx bake add haptics" className="lp-flow-cli" />

          <div className="lp-flow-subcmds">
            <code>{packageCommand('npx bake module new Vibration', manager)}</code>
            <code>{packageCommand('npx bake view new BarcodeScanner', manager)}</code>
          </div>
        </div>

        <div className="lp-flow-stage">
          <div className="lp-code-head lp-code-head-between">
            <span className="inline-flex items-center gap-1.5">
              <Terminal size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Terminal</span>
            </span>
            <span className="lp-bf-code-badge">Registry &amp; private sharing</span>
          </div>
          <div className="lp-flow-code" dangerouslySetInnerHTML={{ __html: code.addCliHtml[manager] }} />
          <div className="lp-flow-strip">
            <div className="lp-own-usage" dangerouslySetInnerHTML={{ __html: code.registryConfigHtml }} />
          </div>
        </div>
      </li>

      {/* STEP 02 — OWN (VS CODE EXPLORER) */}
      <li className="lp-card lp-flow-step">
        <div className="lp-flow-copy">
          <div className="lp-flow-kicker">
            <span className="lp-flow-num lp-flow-num-accent">02</span>
            <span className="lp-flow-label">Own</span>
          </div>
          <h3 className="lp-flow-title">Every native file lives in your workspace</h3>
          <p className="lp-caption">
            No hidden bridge packages in <code>node_modules</code>. The TypeScript spec and platform files sit right in
            your repository, hashed in <code>bake-modules.json</code> so you and your agent own every line.
          </p>

          <div className="lp-vsc-legend">
            <span>
              <em className="lp-vsc-git-m" aria-hidden="true">
                M
              </em>{' '}
              Edited by agent
            </span>
            <span>
              <code className="lp-code-inline">native/</code> Source owned
            </span>
            <span>
              <code className="lp-code-inline">.bake/</code> Generated
            </span>
          </div>
        </div>

        <div
          className="lp-flow-stage lp-vsc"
          aria-label="Workspace file explorer showing owned native modules and views"
        >
          <div className="lp-vsc-bar">
            <span className="lp-vsc-title">EXPLORER</span>
            <span className="lp-vsc-root">MY-APP</span>
          </div>

          <div className="lp-vsc-tree" role="list">
            <div className="lp-vsc-row lp-vsc-dir" role="listitem">
              <span className="lp-vsc-name">
                <ChevronDown size={13} strokeWidth={2} className="lp-vsc-chev" aria-hidden="true" />
                <code>native/</code>
              </span>
              <span className="lp-own-pill lp-own-pill-accent">You own it</span>
            </div>

            <div className="lp-vsc-indent">
              <div className="lp-vsc-row lp-vsc-dir" role="listitem">
                <span className="lp-vsc-name">
                  <ChevronDown size={13} strokeWidth={2} className="lp-vsc-chev" aria-hidden="true" />
                  <code>haptics/</code>
                </span>
                <span className="lp-vsc-meta">copied from registry</span>
              </div>

              <div className="lp-vsc-indent">
                <div className="lp-vsc-row" role="listitem">
                  <span className="lp-vsc-name">
                    <span className="lp-vsc-ext lp-vsc-ext-ts" aria-hidden="true">
                      TS
                    </span>
                    <code>Haptics.native.ts</code>
                  </span>
                  <span className="lp-vsc-meta">spec</span>
                </div>

                <div className="lp-vsc-row lp-vsc-row-modified" role="listitem">
                  <span className="lp-vsc-name">
                    <span className="lp-vsc-ext" aria-hidden="true">
                      SW
                    </span>
                    <code>Haptics.ios.swift</code>
                  </span>
                  <span className="lp-vsc-right">
                    <span className="lp-vsc-meta">iOS · Taptic Engine</span>
                    <span className="lp-vsc-git-m" title="Modified">
                      M
                    </span>
                  </span>
                </div>

                <div className="lp-vsc-row" role="listitem">
                  <span className="lp-vsc-name">
                    <span className="lp-vsc-ext" aria-hidden="true">
                      SW
                    </span>
                    <code>Haptics.mac.swift</code>
                  </span>
                  <span className="lp-vsc-meta">macOS · Force Touch</span>
                </div>

                <div className="lp-vsc-row" role="listitem">
                  <span className="lp-vsc-name">
                    <span className="lp-vsc-ext" aria-hidden="true">
                      KT
                    </span>
                    <code>Haptics.kt</code>
                  </span>
                  <span className="lp-vsc-meta">Android</span>
                </div>

                <div className="lp-vsc-row" role="listitem">
                  <span className="lp-vsc-name">
                    <span className="lp-vsc-ext lp-vsc-ext-ts" aria-hidden="true">
                      TS
                    </span>
                    <code>Haptics.web.ts</code>
                  </span>
                  <span className="lp-vsc-meta">Web</span>
                </div>
              </div>

              <div className="lp-vsc-row lp-vsc-dir" role="listitem">
                <span className="lp-vsc-name">
                  <ChevronDown size={13} strokeWidth={2} className="lp-vsc-chev" aria-hidden="true" />
                  <code>barcode-scanner/</code>
                </span>
                <span className="lp-vsc-meta">iOS · macOS · Android · Web</span>
              </div>

              <div className="lp-vsc-indent">
                <div className="lp-vsc-row" role="listitem">
                  <span className="lp-vsc-name">
                    <span className="lp-vsc-ext lp-vsc-ext-ts" aria-hidden="true">
                      TS
                    </span>
                    <code>BarcodeScanner.native.ts</code>
                  </span>
                  <span className="lp-vsc-meta">NativeView spec</span>
                </div>

                <div className="lp-vsc-row" role="listitem">
                  <span className="lp-vsc-name">
                    <span className="lp-vsc-ext lp-vsc-ext-ts" aria-hidden="true">
                      TS
                    </span>
                    <code>BarcodeScanner.web.ts</code>
                  </span>
                  <span className="lp-vsc-meta">web renderer</span>
                </div>
              </div>
            </div>

            <div className="lp-vsc-row lp-vsc-muted" role="listitem">
              <span className="lp-vsc-name">
                <ChevronRight size={13} strokeWidth={2} className="lp-vsc-chev" aria-hidden="true" />
                <code>.bake/native/</code>
              </span>
              <span className="lp-vsc-meta">generated on build</span>
            </div>

            <div className="lp-vsc-row" role="listitem">
              <span className="lp-vsc-name">
                <span className="lp-vsc-ext" aria-hidden="true">
                  {'{}'}
                </span>
                <code>bake-modules.json</code>
              </span>
              <span className="lp-vsc-meta">SHA-256 lock</span>
            </div>
          </div>
        </div>
      </li>

      {/* STEP 03 — USE IN APP AS A TYPED MODULE */}
      <li className="lp-card lp-flow-step">
        <div className="lp-flow-copy">
          <div className="lp-flow-kicker">
            <span className="lp-flow-num lp-flow-num-signal">03</span>
            <span className="lp-flow-label">Use in app</span>
          </div>
          <h3 className="lp-flow-title">Use the same module in React or Octane</h3>
          <p className="lp-caption">
            Import the module and call it from a handler. The{' '}
            <Link to="/docs/modules/system#haptics" className="lp-link">Haptics</Link> module skips feedback
            on Windows, so you can use the same code on all five platforms.
          </p>

          <p className="lp-own-note">
            Need RevenueCat, Firebase, or Stripe? Pin official SwiftPM/Maven packages in <code>.native.json</code> and
            let your agent write thin glue.{' '}
            <Link to="/docs/guides/native-modules#native-dependencies" className="lp-link">
              Wrapping SDKs →
            </Link>
          </p>
        </div>

        <div className="lp-flow-stage">
          <div className="lp-code-head lp-code-head-between">
            <span className="inline-flex items-center gap-1.5">
              <FileCode2 size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>src/ScanCheckout.tsx</span>
            </span>
            <span className="lp-bf-code-badge">Typed end to end</span>
          </div>
          <div className="lp-flow-code" dangerouslySetInnerHTML={{ __html: code.usageTsxHtml }} />
          <div className="lp-flow-foot">
            <code>.bake/native/&lt;target&gt;/</code>
            <span>HapticsSpec · BakeNativeAppModules · BakeNativeAppViews</span>
            <span className="lp-own-role lp-own-role-ok">Auto-linked</span>
          </div>
        </div>
      </li>
    </ol>
  );
}
