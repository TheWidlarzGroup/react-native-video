// Test app only. The app's audio session is shared with the video library: this module sets
// it up the way an audio library with lock screen controls does, and reads it back, so a flow
// can see what the library did to it (smoke-muted-app-session.yaml). It runs on its own queue, as
// such a library does, while the video library refreshes the session on the main thread.
#import <AVFoundation/AVFoundation.h>
#import <React/RCTBridgeModule.h>

@interface E2EAudioSession : NSObject <RCTBridgeModule>
@end

@implementation E2EAudioSession

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

// .playback in the default mode with no options, active: a session that does not mix, so it
// can own the lock screen controls.
RCT_EXPORT_METHOD(setPlayback : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  AVAudioSession *session = [AVAudioSession sharedInstance];
  NSError *error = nil;
  if (![session setCategory:AVAudioSessionCategoryPlayback
                       mode:AVAudioSessionModeDefault
                    options:0
                      error:&error] ||
      ![session setActive:YES error:&error]) {
    reject(@"audio_session", error.localizedDescription, error);
    return;
  }
  resolve([self current]);
}

RCT_EXPORT_METHOD(read : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  resolve([self current]);
}

- (NSDictionary *)current
{
  AVAudioSession *session = [AVAudioSession sharedInstance];
  AVAudioSessionCategoryOptions options = session.categoryOptions;
  return @{
    @"category" : session.category,
    @"mode" : session.mode,
    @"mixWithOthers" : @((options & AVAudioSessionCategoryOptionMixWithOthers) != 0),
    @"options" : @(options),
  };
}

@end
