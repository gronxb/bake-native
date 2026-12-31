import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Accordion, Accordions } from 'fumadocs-ui/components/accordion';
import { Banner } from 'fumadocs-ui/components/banner';
import { Callout } from 'fumadocs-ui/components/callout';
import { Card, Cards } from 'fumadocs-ui/components/card';
import {
  CodeBlock,
  CodeBlockTab,
  CodeBlockTabs,
  CodeBlockTabsList,
  CodeBlockTabsTrigger,
  Pre,
} from 'fumadocs-ui/components/codeblock';
import { File, Files, Folder } from 'fumadocs-ui/components/files';
import { ImageZoom } from 'fumadocs-ui/components/image-zoom';
import { InlineTOC } from 'fumadocs-ui/components/inline-toc';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { Tab, Tabs, TabsContent, TabsList, TabsTrigger } from 'fumadocs-ui/components/tabs';
import { TypeTable } from 'fumadocs-ui/components/type-table';
import type { MDXComponents } from 'mdx/types';
import {
  BallsScalingChart,
  BenchmarkDemo,
  BenchmarkUpdatedBanner,
  CoinListChart,
  ColdStartChart,
  DesktopVerificationCard,
  FirstInteractionChart,
  Large20Chart,
  ResumabilityChart,
} from './comparison-charts';
import {
  AdoptVsRebuildDiagram,
  DeltaOtaDiagram,
  DirectFastPathDiagram,
  FailClosedPillarsCard,
  MicroNativeArchitectureDiagram,
  MicroNativeCompatGatesDiagram,
  OneEngineStackDiagram,
  ResumabilityTimelineDiagram,
  SnapshotAdaptDiagram,
  StartupOrderDiagram,
} from './concept-diagrams';
import { ResumableModesDiagram } from './resumable-modes-diagram';
import { FrameworkTab, FrameworkTabs } from './framework-tabs';
import { LaunchFrameDiagram } from './launch-frame-diagram';
import { LaunchDiagram } from './launch-diagram';
import { HostEventsMotion } from './motion/host-events-motion';
import { ListAlignmentMotion } from './motion/list-alignment-motion';
import { StackSpacingMotion } from './motion/stack-spacing-motion';
import { TitleBarMotion } from './motion/title-bar-motion';
import { ViewportFitMotion } from './motion/viewport-fit-motion';
import { NorrowDemos } from './norrow-demos';
import { TeaserVideo } from './teaser-video';

function SupportTable({ columns, rows }: { columns: string[]; rows: string[][] }) {
  return (
    <div className="overflow-x-auto">
      <table>
        <thead>
          <tr>{columns.map((name) => <th key={name} scope="col">{name}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((value, column) => (
                <td key={column}>{value.split('`').map((part, i) => i % 2 ? <code key={i}>{part}</code> : part)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    img: ({ className, ...props }: React.ComponentProps<'img'>) => (
      <ImageZoom
        {...(props as Parameters<typeof ImageZoom>[0])}
        className={`mx-auto my-4 max-h-[min(42vh,320px)] max-w-full w-auto rounded-xl border border-fd-border object-contain shadow-sm ${className ?? ''}`}
      />
    ),
    AdoptVsRebuildDiagram,
    Accordion,
    Accordions,
    BallsScalingChart,
    Banner,
    BenchmarkDemo,
    BenchmarkUpdatedBanner,
    Callout,
    SupportTable,
    Card,
    Cards,
    CodeBlock,
    CodeBlockTab,
    CodeBlockTabs,
    CodeBlockTabsList,
    CodeBlockTabsTrigger,
    CoinListChart,
    ColdStartChart,
    DeltaOtaDiagram,
    DesktopVerificationCard,
    DirectFastPathDiagram,
    FailClosedPillarsCard,
    File,
    Files,
    FirstInteractionChart,
    Folder,
    FrameworkTab,
    FrameworkTabs,
    HostEventsMotion,
    ListAlignmentMotion,
    ImageZoom,
    InlineTOC,
    Large20Chart,
    LaunchDiagram,
    LaunchFrameDiagram,
    MicroNativeArchitectureDiagram,
    MicroNativeCompatGatesDiagram,
    NorrowDemos,
    OneEngineStackDiagram,
    Pre,
    ResumabilityChart,
    ResumableModesDiagram,
    ResumabilityTimelineDiagram,
    SnapshotAdaptDiagram,
    StackSpacingMotion,
    StartupOrderDiagram,
    Step,
    Steps,
    Tab,
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger,
    TeaserVideo,
    TypeTable,
    TitleBarMotion,
    ViewportFitMotion,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
