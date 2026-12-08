import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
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
  'mp4-swap-players' | 'mp4-view-reattach' | 'mp4-player-while-clipped'
>;

export const isSharedViewsScenario = (
  scenario: ScenarioName
): scenario is SharedViewsScenario =>
  scenario === 'mp4-swap-players' ||
  scenario === 'mp4-view-reattach' ||
  scenario === 'mp4-player-while-clipped';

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

/**
 * mp4-player-while-clipped: the view is a row of a ScrollView with removeClippedSubviews (as a
 * feed), scrolled out of sight. While it is cut out of the window it gets the second player (a
 * feed that reuses players for its rows), then the list scrolls back. The second player is then
 * loaded again and must draw its first frame in that view. Scrolling a ScrollView is how the
 * bug was first seen (a feed); the plain View of mp4-view-reattach did not show it.
 */
const CLIPPED_STEPS = ['shown', 'outside', 'swapped', 'back'] as const;
// How far the list scrolls to take the row out of sight.
const CLIPPED_SCROLL = 1200;

/** One screen per scenario, like ScenarioScreen. Nothing here is tapped. */
export function SharedViewsScreen({
  scenario,
}: {
  scenario: SharedViewsScenario;
}) {
  const swapScenario = scenario === 'mp4-swap-players';
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const clippedScenario = scenario === 'mp4-player-while-clipped';
  const steps: readonly string[] = clippedScenario
    ? CLIPPED_STEPS
    : REATTACH_STEPS;
  const lastStep = swapScenario ? 1 : steps.length - 1;
  const [step, setStep] = useState(0);
  const moved = useRef(false);
  const shown = useRef(new Set<PlayerName>());

  const onFirstFrame = (name: PlayerName) => {
    eventLog.log(`onReadyToDisplay: ${name} player`);
    if (moved.current) {
      eventLog.handle({ type: 'frameAfterMove', player: name });
      return;
    }
    // In mp4-player-while-clipped only the first player has a view to start with.
    if (clippedScenario && name !== 'first') return;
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
  // source, which the second one refused (IllegalArgumentException, onError); on iOS the second
  // load cancelled the first one's (source/cancelled).
  const second = useVideoPlayer(
    swapScenario ? first.source : scenarioSource(scenario),
    (player) => {
      if (swapScenario || clippedScenario) start(player, 'second');
    }
  );

  useEffect(() => {
    if (step === 0) return;
    eventLog.log(swapScenario ? 'players swapped' : `view: ${steps[step]}`);
    const timer = setTimeout(() => {
      if (step < lastStep) {
        setStep(step + 1);
        return;
      }
      // The last step is on screen: load again, so that a player with a view has a first
      // frame to draw.
      moved.current = true;
      eventLog.handle({ type: 'viewsMoved' });
      const reloaded = swapScenario
        ? [first, second]
        : clippedScenario
          ? [second]
          : [first];
      for (const player of reloaded) {
        player
          .replaceSourceAsync(scenarioSource(scenario))
          .then(() => player.play())
          .catch((error) => eventLog.log(`reload failed: ${String(error)}`));
      }
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [
    step,
    lastStep,
    swapScenario,
    clippedScenario,
    steps,
    scenario,
    first,
    second,
  ]);

  // mp4-player-while-clipped: the row goes out of sight for 'outside' and 'swapped'.
  useEffect(() => {
    if (scenario !== 'mp4-player-while-clipped') return;
    const away = step === 1 || step === 2;
    scrollRef.current?.scrollTo({
      y: away ? CLIPPED_SCROLL : 0,
      animated: false,
    });
  }, [scenario, step]);

  const swapped = swapScenario && step > 0;
  const outside =
    !swapScenario && (steps[step] === 'outside' || steps[step] === 'swapped');
  const secondView = !swapScenario && steps[step] === 'second view';
  // The view keeps the second player from the moment it got it outside the window.
  const clippedPlayer =
    clippedScenario && step >= CLIPPED_STEPS.indexOf('swapped')
      ? second
      : first;

  return (
    <View style={styles.screen} testID={`scenario-${scenario}`}>
      <Text>scenario:{scenario}</Text>
      {swapScenario ? (
        <View style={styles.row}>
          <VideoView player={swapped ? second : first} style={styles.half} />
          <VideoView player={swapped ? first : second} style={styles.half} />
        </View>
      ) : clippedScenario ? (
        <View style={styles.row}>
          <ScrollView
            ref={scrollRef}
            style={styles.window}
            scrollEnabled={false}
            removeClippedSubviews
          >
            <View collapsable={false} style={styles.listRow}>
              <VideoView player={clippedPlayer} style={styles.fill} />
            </View>
            <View style={styles.listSpacer} />
          </ScrollView>
        </View>
      ) : (
        <View style={styles.row}>
          <View style={styles.window} removeClippedSubviews>
            <View
              collapsable={false}
              style={[styles.slot, outside && styles.outside]}
            >
              <VideoView player={clippedPlayer} style={styles.fill} />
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
  listRow: { height: 120 },
  listSpacer: { height: CLIPPED_SCROLL + 600 },
});
