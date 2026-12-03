import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
// v7 API only, as in ScenarioScreen (see e2e/CONTEXT.md)
import {
  useVideoPlayer,
  VideoView,
  type VideoPlayer,
} from 'react-native-video';
import type { ScenarioName } from './deepLink';
import { eventLog } from './eventLog';
import { EventLogPanel } from './EventLogPanel';
import { scenarioSource } from './fixtures';

export type SharedViewsScenario = Extract<
  ScenarioName,
  'mp4-swap-players' | 'mp4-view-reattach'
>;

export const isSharedViewsScenario = (
  scenario: ScenarioName
): scenario is SharedViewsScenario =>
  scenario === 'mp4-swap-players' || scenario === 'mp4-view-reattach';

type PlayerName = 'first' | 'second';

// Long enough for a step to reach the native views before the next one.
const STEP_MS = 800;

/**
 * mp4-view-reattach, one step every STEP_MS once the clip has shown its first frame. The
 * parent of the first view clips what is outside of it (`removeClippedSubviews`), so moving
 * the view outside takes it off the window without React unmounting it, as a covered screen
 * or a list row does. A second view of the same player then comes and goes: the player has
 * to return to the first one.
 */
const REATTACH_STEPS = [
  'shown',
  'outside',
  'back',
  'second view',
  'second view gone',
] as const;

/** One screen per scenario, like ScenarioScreen. Nothing here is tapped. */
export function SharedViewsScreen({
  scenario,
}: {
  scenario: SharedViewsScenario;
}) {
  const swapScenario = scenario === 'mp4-swap-players';
  const lastStep = swapScenario ? 1 : REATTACH_STEPS.length - 1;
  const [step, setStep] = useState(0);
  const moved = useRef(false);
  const shown = useRef(new Set<PlayerName>());

  const onFirstFrame = (name: PlayerName) => {
    eventLog.log(`onReadyToDisplay: ${name} player`);
    if (moved.current) {
      eventLog.handle({ type: 'frameAfterMove', player: name });
      return;
    }
    shown.current.add(name);
    if (shown.current.size === (swapScenario ? 2 : 1)) {
      setStep((current) => Math.max(current, 1));
    }
  };

  const start = (player: VideoPlayer, name: PlayerName) => {
    player.addEventListener('onReadyToDisplay', () => onFirstFrame(name));
    player.addEventListener('onError', ({ code }) =>
      eventLog.handle({ type: 'onError', code })
    );
    player
      .initialize()
      .then(() => player.play())
      .catch((error) => eventLog.log(`initialize failed: ${String(error)}`));
  };

  // The setup callbacks run during the first render, in this order (ScenarioScreen).
  const first = useVideoPlayer(scenarioSource(scenario), (player) => {
    eventLog.reset();
    eventLog.log(`scenario:${scenario}`);
    start(player, 'first');
  });
  // mp4-swap-players: the second player takes the first one's source object, as an app does
  // with useVideoPlayer(other.source). On Android both players were given the same Media3
  // source, which the second one refused (IllegalArgumentException, onError).
  const second = useVideoPlayer(
    swapScenario ? first.source : scenarioSource(scenario),
    (player) => {
      if (swapScenario) start(player, 'second');
    }
  );

  useEffect(() => {
    if (step === 0) return;
    eventLog.log(
      swapScenario ? 'players swapped' : `view: ${REATTACH_STEPS[step]}`
    );
    const timer = setTimeout(() => {
      if (step < lastStep) {
        setStep(step + 1);
        return;
      }
      // The last step is on screen: load again, so that a player with a view has a first
      // frame to draw.
      moved.current = true;
      eventLog.handle({ type: 'viewsMoved' });
      for (const player of swapScenario ? [first, second] : [first]) {
        player
          .replaceSourceAsync(scenarioSource(scenario))
          .then(() => player.play())
          .catch((error) => eventLog.log(`reload failed: ${String(error)}`));
      }
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [step, lastStep, swapScenario, scenario, first, second]);

  const swapped = swapScenario && step > 0;
  const outside = !swapScenario && REATTACH_STEPS[step] === 'outside';
  const secondView = !swapScenario && REATTACH_STEPS[step] === 'second view';

  return (
    <View style={styles.screen} testID={`scenario-${scenario}`}>
      <Text>scenario:{scenario}</Text>
      {swapScenario ? (
        <View style={styles.row}>
          <VideoView player={swapped ? second : first} style={styles.half} />
          <VideoView player={swapped ? first : second} style={styles.half} />
        </View>
      ) : (
        <View style={styles.row}>
          <View style={styles.window} removeClippedSubviews>
            <View
              collapsable={false}
              style={[styles.slot, outside && styles.outside]}
            >
              <VideoView player={first} style={styles.fill} />
            </View>
          </View>
          {secondView ? <VideoView player={first} style={styles.half} /> : null}
        </View>
      )}
      <EventLogPanel />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  row: { flexDirection: 'row', height: 120 },
  half: { width: '50%', height: 120 },
  window: { width: '50%', height: 120, overflow: 'hidden' },
  slot: { position: 'absolute', left: 0, right: 0, top: 0, height: 120 },
  outside: { top: 600 },
  fill: { flex: 1 },
});
