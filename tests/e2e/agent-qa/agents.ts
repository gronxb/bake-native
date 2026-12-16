// Model QA is opt-in (E2E_AGENT_QA=1): `e2e.config.ts` loads this module, resolves a model and
// collects agent-qa/**/*.e2e.ts only then. The five-platform suite itself is locator-only.
//   Model: AI_GATEWAY_API_KEY (gateway), else OPENAI_API_KEY (@ai-sdk/openai), else the local
//   `e2e login openai` session (ChatGPT). E2E_AGENT_MODEL overrides the model id.
import { openai } from '@ai-sdk/openai';
import { mobileTools } from '@e2e-dev/mobile/tools';
import { gateway } from 'ai';
import { chatgpt } from 'e2e/oauth/chatgpt';

export const AGENT_QA_TESTS = ['agent-qa/**/*.e2e.ts'];

type Env = Readonly<Record<string, string | undefined>>;
type MobileEngine = Parameters<typeof mobileTools>[0];

function resolveAgentModel(env: Env) {
  const override = env.E2E_AGENT_MODEL?.trim();
  if (env.AI_GATEWAY_API_KEY) {
    return gateway(override || 'openai/gpt-6-luna-fast');
  }
  if (env.OPENAI_API_KEY) {
    return openai(override || 'gpt-4o');
  }
  return chatgpt(override || 'gpt-6-luna');
}

const brownfieldContext = [
  'BakeNative Brownfield is a cross-platform mobile and web showcase app (com.bakenative.examples.brownfield) running identical screens on Web, iOS (UIKit/SwiftUI), Android (Views/Compose), and macOS.',
  'Screens open directly via launch arguments or URLs; the top navigation bar shows the screen title and Back / Navigate up button.',
  'Universal UI ("Controls") has Settings heading, truncated single-line text, Save/Share/Later buttons, Pressed N times counter, Notifications and Sync over cellular switches, Remember me checkbox, Volume slider, Theme/Size pickers, Ada and Notes text inputs, and a Controls/About tab bar.',
  'Registry modules shows a "Registry modules" heading, "Run all 20 modules" button, and category cards (System, Behavior Primitives, Device & Hardware, Storage & Security).',
  'System modules has Copy text, Paste text, Open example.com, Can open, and Share buttons with result lines next to each. Copy text resolves void as "copy ok: null", "copy ok: undefined", or "copy ok: -" (all are expected success) and Paste text prints "paste ok: \\"bakenative clipboard <N>\\"".',
  'Embedded Order screen combines native summary/delivery-speed controls (Standard/Express) with a BakeNative delivery card (No tip, $2, $5). Embedded Home screen combines native Week/Month controls with a BakeNative steps bar chart.',
].join(' ');

/** The spec glob and the `agents` block of a run with model QA, over the mobile targets' engines. */
export function agentQa(engines: [MobileEngine, ...MobileEngine[]], env: Env = process.env) {
  const model = resolveAgentModel(env);
  const tools = mobileTools(...engines);
  return {
    tests: AGENT_QA_TESTS,
    agents: {
      default: {
        model,
        context: brownfieldContext,
        system:
          'You are a careful cross-platform QA engineer verifying BakeNative screens on Web, iOS, and Android. Act decisively using visible labels and verify each expected UI change on screen.',
        tools,
        maxSteps: 20,
        maxModelCalls: 20,
      },
      parity: {
        model,
        context: brownfieldContext,
        system:
          'You are auditing cross-platform UI and behavioral parity. Reject screens where controls overlap the status bar or navigation bar, render blank/missing, or fail to update state after interaction.',
        tools,
        maxSteps: 20,
        maxModelCalls: 20,
      },
    },
  };
}
