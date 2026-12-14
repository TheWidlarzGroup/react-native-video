import { NativeModules, Platform } from 'react-native';

/** The app's audio session as AVAudioSession reports it (test-app/ios/E2EAudioSession). */
export type AudioSessionState = {
  category: string;
  mode: string;
  mixWithOthers: boolean;
  options: number;
};

type E2EAudioSessionModule = {
  /** .playback in the default mode, no options, active: what an audio library sets up. */
  setPlayback(): Promise<AudioSessionState>;
  read(): Promise<AudioSessionState>;
};

/** iOS only: the session is shared by the app and the video library. */
export const e2eAudioSession: E2EAudioSessionModule | undefined =
  Platform.OS === 'ios' ? NativeModules.E2EAudioSession : undefined;
