# Test app only: lets the e2e scenarios set the app's own audio session and read it back
# (smoke-muted-app-session.yaml). Added to the app target in ../Podfile.
Pod::Spec.new do |s|
  s.name         = "E2EAudioSession"
  s.version      = "1.0.0"
  s.summary      = "Sets and reads the app's audio session for the E2E test app."
  s.homepage     = "https://github.com/TheWidlarzGroup/react-native-video"
  s.license      = "MIT"
  s.authors      = "react-native-video"
  s.platforms    = { :ios => min_ios_version_supported }
  s.source       = { :git => "https://github.com/TheWidlarzGroup/react-native-video.git" }
  s.source_files = "*.{h,m}"
  s.dependency "React-Core"
end
