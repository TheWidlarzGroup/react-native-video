# Applied to apps that use the library (consumerProguardFiles in build.gradle).

# BufferingStrategyLoadControl finds this method by name on a proxy of LoadControl.
-keepclassmembers interface androidx.media3.exoplayer.LoadControl {
  boolean shouldContinueLoading(androidx.media3.exoplayer.LoadControl$Parameters);
}
