import { Apple, Android, type HybridObject } from 'react-native-nitro-modules';

export * from '#nitro/PluginManager';

@Apple({
  language: 'swift',
  implementation: { className: 'PluginManager' },
})
@Android({
  language: 'kotlin',
  implementation: { className: 'PluginManager' },
})
export declare class PluginManager extends HybridObject {
  constructor();

  enable(): void;
  disable(): void;
  readonly isEnabled: boolean;
}
