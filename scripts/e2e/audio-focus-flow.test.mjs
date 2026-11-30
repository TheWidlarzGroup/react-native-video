import { readFileSync } from 'node:fs';
import { test, expect } from 'bun:test';
import { LOOPING_SCENARIOS } from '../../test-app/src/e2e/deepLink';

// A clip that ends gives the audio focus up, and a call that rings after that (a busy emulator
// rings seconds after the command) takes nothing: neither event would come. startScenario() in
// ScenarioScreen.tsx sets `loop` for these scenarios; that line is not checked here.
test('smoke-audio-focus plays a scenario whose clip repeats', () => {
  const flow = readFileSync(
    new URL('../../e2e/flows/smoke-audio-focus.yaml', import.meta.url),
    'utf8'
  );
  const scenario = flow.match(/^\s*SCENARIO: (\S+)$/m)?.[1];
  expect(LOOPING_SCENARIOS).toContain(scenario);
});
