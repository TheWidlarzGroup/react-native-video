package com.brentvatne.exoplayer;

import static androidx.media3.common.C.CONTENT_TYPE_DASH;
import static androidx.media3.common.C.CONTENT_TYPE_HLS;
import static androidx.media3.common.C.CONTENT_TYPE_OTHER;
import static androidx.media3.common.C.CONTENT_TYPE_RTSP;
import static androidx.media3.common.C.CONTENT_TYPE_SS;
import static androidx.media3.common.C.TIME_END_OF_SOURCE;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.app.AlertDialog;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.text.TextUtils;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.view.accessibility.CaptioningManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.WorkerThread;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Metadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.StreamKey;
import androidx.media3.common.Timeline;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.text.CueGroup;
import androidx.media3.common.util.Util;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.LoadControl;
import androidx.media3.exoplayer.analytics.PlayerId;
import androidx.media3.exoplayer.dash.DashMediaSource;
import androidx.media3.exoplayer.dash.DashUtil;
import androidx.media3.exoplayer.dash.DefaultDashChunkSource;
import androidx.media3.exoplayer.dash.manifest.AdaptationSet;
import androidx.media3.exoplayer.dash.manifest.DashManifest;
import androidx.media3.exoplayer.dash.manifest.Period;
import androidx.media3.exoplayer.dash.manifest.Representation;
import androidx.media3.exoplayer.drm.DefaultDrmSessionManager;
import androidx.media3.exoplayer.drm.DefaultDrmSessionManagerProvider;
import androidx.media3.exoplayer.drm.DrmSessionEventListener;
import androidx.media3.exoplayer.drm.DrmSessionManager;
import androidx.media3.exoplayer.drm.DrmSessionManagerProvider;
import androidx.media3.exoplayer.drm.FrameworkMediaDrm;
import androidx.media3.exoplayer.drm.HttpMediaDrmCallback;
import androidx.media3.exoplayer.drm.UnsupportedDrmException;
import androidx.media3.exoplayer.hls.HlsMediaSource;
import androidx.media3.exoplayer.ima.ImaAdsLoader;
import androidx.media3.exoplayer.ima.ImaServerSideAdInsertionMediaSource;
import androidx.media3.exoplayer.ima.ImaServerSideAdInsertionUriBuilder;
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo;
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil;
import androidx.media3.exoplayer.rtsp.RtspMediaSource;
import androidx.media3.exoplayer.smoothstreaming.DefaultSsChunkSource;
import androidx.media3.exoplayer.smoothstreaming.SsMediaSource;
import androidx.media3.exoplayer.source.ClippingMediaSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.source.MergingMediaSource;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.exoplayer.source.TrackGroupArray;
import androidx.media3.exoplayer.source.ads.AdsMediaSource;
import androidx.media3.exoplayer.trackselection.AdaptiveTrackSelection;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.exoplayer.trackselection.ExoTrackSelection;
import androidx.media3.exoplayer.trackselection.MappingTrackSelector;
import androidx.media3.exoplayer.trackselection.TrackSelection;
import androidx.media3.exoplayer.trackselection.TrackSelectionArray;
import androidx.media3.exoplayer.upstream.BandwidthMeter;
import androidx.media3.exoplayer.upstream.Allocator;
import androidx.media3.exoplayer.upstream.CmcdConfiguration;
import androidx.media3.exoplayer.upstream.DefaultAllocator;
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter;
import androidx.media3.exoplayer.util.EventLogger;
import androidx.media3.extractor.metadata.emsg.EventMessage;
import androidx.media3.extractor.metadata.id3.Id3Frame;
import androidx.media3.extractor.metadata.id3.TextInformationFrame;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;
import androidx.media3.extractor.text.SubtitleParser;
import androidx.media3.session.MediaSessionService;

import com.brentvatne.common.api.AdsProps;
import com.brentvatne.common.api.BufferConfig;
import com.brentvatne.common.api.BufferingStrategy;
import com.brentvatne.common.api.ControlsConfig;
import com.brentvatne.common.api.DRMProps;
import com.brentvatne.common.api.ResizeMode;
import com.brentvatne.common.api.SideLoadedTextTrack;
import com.brentvatne.common.api.Source;
import com.brentvatne.common.api.SubtitleStyle;
import com.brentvatne.common.api.TimedMetadata;
import com.brentvatne.common.api.Track;
import com.brentvatne.common.api.VideoTrack;
import com.brentvatne.common.react.VideoEventEmitter;
import com.brentvatne.common.toolbox.DebugLog;
import com.brentvatne.common.toolbox.ReactBridgeUtils;
import com.brentvatne.react.BuildConfig;
import com.brentvatne.react.R;
import com.brentvatne.react.ReactNativeVideoManager;
import com.brentvatne.receiver.AudioBecomingNoisyReceiver;
import com.brentvatne.receiver.BecomingNoisyListener;
import com.brentvatne.receiver.PictureInPictureReceiver;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.uimanager.ThemedReactContext;
import com.google.ads.interactivemedia.v3.api.AdError;
import com.google.ads.interactivemedia.v3.api.AdErrorEvent;
import com.google.ads.interactivemedia.v3.api.AdEvent;
import com.google.ads.interactivemedia.v3.api.ImaSdkFactory;
import com.google.ads.interactivemedia.v3.api.ImaSdkSettings;
import com.google.common.collect.ImmutableList;

import java.lang.ref.WeakReference;
import java.lang.reflect.Method;
import java.net.CookieHandler;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

@SuppressLint("ViewConstructor")
public class ReactExoplayerView extends FrameLayout implements
        LifecycleEventListener,
        Player.Listener,
        BandwidthMeter.EventListener,
        BecomingNoisyListener,
        DrmSessionEventListener,
        AdEvent.AdEventListener,
        AdErrorEvent.AdErrorListener {

    public static final double DEFAULT_MAX_HEAP_ALLOCATION_PERCENT = 1;
    public static final double DEFAULT_MIN_BUFFER_MEMORY_RESERVE = 0;

    private static final String TAG = "ReactExoplayerView";
    private static final String SIDE_LOADED_TEXT_TRACK_ID_PREFIX = "external-subtitle-";

    private static final CookieManager DEFAULT_COOKIE_MANAGER;
    private static final int SHOW_PROGRESS = 1;

    static {
        DEFAULT_COOKIE_MANAGER = new CookieManager();
        DEFAULT_COOKIE_MANAGER.setCookiePolicy(CookiePolicy.ACCEPT_ORIGINAL_SERVER);
    }

    protected final VideoEventEmitter eventEmitter;
    private final ReactExoplayerConfig config;
    private DefaultBandwidthMeter bandwidthMeter;
    private Player.Listener eventListener;

    private ExoPlayerView exoPlayerView;
    private FullScreenPlayerView fullScreenPlayerView;
    private ImaAdsLoader adsLoader;
    private ImaServerSideAdInsertionMediaSource.AdsLoader daiAdsLoader;

    private DataSource.Factory mediaDataSourceFactory;
    private ExoPlayer player;
    private DefaultTrackSelector trackSelector;
    private boolean playerNeedsSource;
    private ServiceConnection playbackServiceConnection;
    private PlaybackServiceBinder playbackServiceBinder;

    // logger to be enable by props
    private EventLogger debugEventLogger = null;
    private boolean enableDebug = false;
    private static final String TAG_EVENT_LOGGER = "RNVExoplayer";

    private int resumeWindow;
    private long resumePosition;
    private boolean loadVideoStarted;
    private boolean isFullscreen;
    private boolean isInBackground;
    private boolean isPaused;
    private boolean isBuffering;
    private boolean muted = false;
    public boolean enterPictureInPictureOnLeave = false;
    private PictureInPictureParams.Builder pictureInPictureParamsBuilder;
    private boolean hasAudioFocus = false;
    private float rate = 1f;
    private AudioOutput audioOutput = AudioOutput.SPEAKER;
    private float audioVolume = 1f;
    private int maxBitRate = 0;
    private boolean hasDrmFailed = false;
    private boolean isUsingContentResolution = false;
    private boolean selectTrackWhenReady = false;
    private final Handler mainHandler;
    private Runnable mainRunnable;
    private Runnable pipListenerUnsubscribe;
    private boolean useCache = false;
    private boolean disableCache = false;
    private ControlsConfig controlsConfig = new ControlsConfig();
    private final Map<View, Integer> rootViewChildrenOriginalVisibility = new HashMap<>();
    // The activity has one PiP window, so only one player moves its view into the root: the one that called
    // enterPictureInPictureMode(); otherwise (auto-enter, or PiP started by the app) the first one with
    // enterPictureInPictureOnLeave, or failing that the first one notified.
    private static WeakReference<ReactExoplayerView> pictureInPictureOwner = new WeakReference<>(null);
    private static boolean pictureInPictureOwnerIsFallback = false;

    /*
     * When user is seeking first called is on onPositionDiscontinuity -> DISCONTINUITY_REASON_SEEK
     * Then we set if to false when playback is back in onIsPlayingChanged -> true
     */
    private boolean isSeeking = false;
    private long seekPosition = -1;
    private boolean hasVideoEnded = false;

    // Props from React
    // volatile: RNVLoadControl.shouldContinueLoading reads this from the playback thread while the
    // setters below run on the UI thread.
    private volatile Source source = new Source();
    private boolean repeat;
    private String audioTrackType;
    private String audioTrackValue;
    private String videoTrackType;
    private String videoTrackValue;
    private String textTrackType = "disabled";
    private String textTrackValue;
    private boolean disableFocus;
    private boolean focusable = true;
    private volatile BufferingStrategy.BufferingStrategyEnum bufferingStrategy;
    private boolean disableDisconnectError;
    private boolean preventsDisplaySleepDuringVideoPlayback = true;
    private float mProgressUpdateInterval = 250.0f;
    protected boolean playInBackground = false;
    private boolean mReportBandwidth = false;
    private boolean controls = false;

    private boolean showNotificationControls = false;
    // \ End props

    // React
    private final ThemedReactContext themedReactContext;
    private final AudioManager audioManager;
    private final AudioBecomingNoisyReceiver audioBecomingNoisyReceiver;
    private final PictureInPictureReceiver pictureInPictureReceiver;
    private final AudioManager.OnAudioFocusChangeListener audioFocusChangeListener;

    // store last progress event values to avoid sending unnecessary messages
    private long lastPos = -1;
    private long lastBufferDuration = -1;
    private long lastDuration = -1;

    private boolean viewHasDropped = false;
    private int selectedSpeedIndex = 1; // Default is 1.0x

    private final String instanceId = String.valueOf(UUID.randomUUID());

    private CmcdConfiguration.Factory cmcdConfigurationFactory;

    public void setCmcdConfigurationFactory(CmcdConfiguration.Factory factory) {
        this.cmcdConfigurationFactory = factory;
    }

    private void updateProgress() {
        if (player != null) {
            if (exoPlayerView != null && isPlayingAd() && controls) {
                exoPlayerView.hideController();
            }
            long bufferedDuration = player.getBufferedPercentage() * player.getDuration() / 100;
            long duration = player.getDuration();
            long pos = player.getCurrentPosition();
            if (pos > duration) {
                pos = duration;
            }

            if (lastPos != pos
                    || lastBufferDuration != bufferedDuration
                    || lastDuration != duration) {
                lastPos = pos;
                lastBufferDuration = bufferedDuration;
                lastDuration = duration;
                eventEmitter.onVideoProgress.invoke(pos, bufferedDuration, player.getDuration(), getPositionInFirstPeriodMsForCurrentWindow(pos));
            }
        }
    }

    private final Handler progressHandler = new Handler(Looper.getMainLooper()) {
        @Override
        public void handleMessage(Message msg) {
            if (msg.what == SHOW_PROGRESS) {
                updateProgress();
                msg = obtainMessage(SHOW_PROGRESS);
                sendMessageDelayed(msg, Math.round(mProgressUpdateInterval));
            }
        }
    };

    public double getPositionInFirstPeriodMsForCurrentWindow(long currentPosition) {
        Timeline.Window window = new Timeline.Window();
        if(!player.getCurrentTimeline().isEmpty()) {
            player.getCurrentTimeline().getWindow(player.getCurrentMediaItemIndex(), window);
        }
        return window.windowStartTimeMs + currentPosition;
    }

    public ReactExoplayerView(ThemedReactContext context, ReactExoplayerConfig config) {
        super(context);
        this.themedReactContext = context;
        this.eventEmitter = new VideoEventEmitter();
        this.config = config;
        this.bandwidthMeter = config.getBandwidthMeter();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && pictureInPictureParamsBuilder == null) {
            this.pictureInPictureParamsBuilder = new PictureInPictureParams.Builder();
        }
        mainHandler = new Handler();

        createViews();

        audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        themedReactContext.addLifecycleEventListener(this);
        audioBecomingNoisyReceiver = new AudioBecomingNoisyReceiver(themedReactContext);
        audioFocusChangeListener = new OnAudioFocusChangedListener(this, themedReactContext);
        pictureInPictureReceiver = new PictureInPictureReceiver(this, themedReactContext);
    }

    private boolean isPlayingAd() {
        return player != null && player.isPlayingAd();
    }

    private void createViews() {
        if (CookieHandler.getDefault() != DEFAULT_COOKIE_MANAGER) {
            CookieHandler.setDefault(DEFAULT_COOKIE_MANAGER);
        }

        LayoutParams layoutParams = new LayoutParams(
                LayoutParams.MATCH_PARENT,
                LayoutParams.MATCH_PARENT);
        exoPlayerView = new ExoPlayerView(getContext());
        exoPlayerView.addOnLayoutChangeListener( (View v, int l, int t, int r, int b, int ol, int ot, int or, int ob) ->
                PictureInPictureUtil.applySourceRectHint(themedReactContext, pictureInPictureParamsBuilder, exoPlayerView)
        );
        exoPlayerView.setLayoutParams(layoutParams);
        addView(exoPlayerView, 0, layoutParams);

        exoPlayerView.setFocusable(this.focusable);
    }

    @Override
    protected void onDetachedFromWindow() {
        cleanupPlaybackService();
        super.onDetachedFromWindow();
    }

    // LifecycleEventListener implementation
    @Override
    public void onHostResume() {
        if (!playInBackground || !isInBackground) {
            setPlayWhenReady(!isPaused);
        }
        isInBackground = false;
    }

    @Override
    public void onHostPause() {
        isInBackground = true;
        Activity activity = themedReactContext.getCurrentActivity();
        boolean isInPictureInPicture = Util.SDK_INT >= Build.VERSION_CODES.N && activity != null && activity.isInPictureInPictureMode();
        boolean isInMultiWindowMode = Util.SDK_INT >= Build.VERSION_CODES.N && activity != null && activity.isInMultiWindowMode();
        if (playInBackground || isInPictureInPicture || isInMultiWindowMode) {
            return;
        }
        setPlayWhenReady(false);
    }

    @Override
    public void onHostDestroy() {
        cleanUpResources();
    }

    public void cleanUpResources() {
        stopPlayback();
        themedReactContext.removeLifecycleEventListener(this);
        if (pictureInPictureOwner.get() == this) pictureInPictureOwner = new WeakReference<>(null);
        restoreRootViewChildren(false);
        releasePlayer();
        viewHasDropped = true;
    }

    //BandwidthMeter.EventListener implementation
    @Override
    public void onBandwidthSample(int elapsedMs, long bytes, long bitrate) {
        if (mReportBandwidth) {
            if (player == null) {
                eventEmitter.onVideoBandwidthUpdate.invoke(bitrate, 0, 0, null);
            } else {
                Format videoFormat = player.getVideoFormat();
                boolean isRotatedContent = videoFormat != null && (videoFormat.rotationDegrees == 90 || videoFormat.rotationDegrees == 270);
                int width = videoFormat != null ? (isRotatedContent ? videoFormat.height : videoFormat.width) : 0;
                int height = videoFormat != null ? (isRotatedContent ? videoFormat.width : videoFormat.height) : 0;
                String trackId = videoFormat != null ? videoFormat.id : null;
                eventEmitter.onVideoBandwidthUpdate.invoke(bitrate, height, width, trackId);
            }
        }
    }

    // Internal methods

    /**
     * Toggling the visibility of the player control view
     */
    private void togglePlayerControlVisibility() {
        if (player == null) return;
        if (exoPlayerView.isControllerVisible()) {
            exoPlayerView.hideController();
        } else {
            exoPlayerView.showController();
        }
    }

    private void initializePlayerControl() {
        exoPlayerView.setPlayer(player);
        
        exoPlayerView.setControllerVisibilityListener(visibility -> {
            boolean isVisible = visibility == View.VISIBLE;
            eventEmitter.onControlsVisibilityChange.invoke(isVisible);
        });

        exoPlayerView.setFullscreenButtonClickListener(isFullscreen -> {
            setFullscreen(!this.isFullscreen);
        });

        updateControllerConfig();
    }

    private void updateControllerConfig() {
        if (exoPlayerView == null) return;

        exoPlayerView.setControllerShowTimeoutMs(5000);
        exoPlayerView.setControllerAutoShow(true);
        exoPlayerView.setControllerHideOnTouch(true);

        updateControllerVisibility();
    }

    private void updateControllerVisibility() {
        if (exoPlayerView == null) return;

        exoPlayerView.setUseController(controls || isFullscreen);
    }

    private void openSettings() {
        AlertDialog.Builder builder = new AlertDialog.Builder(themedReactContext);
        builder.setTitle(R.string.settings);
        String[] settingsOptions = {themedReactContext.getString(R.string.playback_speed)};
        builder.setItems(settingsOptions, (dialog, which) -> {
            if (which == 0) {
                showPlaybackSpeedOptions();
            }
        });
        builder.show();
    }

    private void showPlaybackSpeedOptions() {
        String[] speedOptions = {"0.5x", "1.0x", "1.5x", "2.0x"};
        AlertDialog.Builder builder = new AlertDialog.Builder(themedReactContext);
        builder.setTitle(R.string.select_playback_speed);

        builder.setSingleChoiceItems(speedOptions, selectedSpeedIndex, (dialog, which) -> {
            selectedSpeedIndex = which;
            float speed = 1.0f;
            switch (which) {
                case 0:
                    speed = 0.5f;
                    break;
                case 2:
                    speed = 1.5f;
                    break;
                case 3:
                    speed = 2.0f;
                    break;
                default:
                    speed = 1.0f;;
            };
            setRateModifier(speed);
        });
        builder.show();
    }

    /**
     * Update the layout
     * @param view  view needs to update layout
     *
     * This is a workaround for the open bug in react-native: <a href="https://github.com/facebook/react-native/issues/17968">...</a>
     */
    private void reLayout(View view) {
        if (view == null) return;
        view.measure(MeasureSpec.makeMeasureSpec(getMeasuredWidth(), MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(getMeasuredHeight(), MeasureSpec.EXACTLY));
        view.layout(view.getLeft(), view.getTop(), view.getMeasuredWidth(), view.getMeasuredHeight());
    }

    private void refreshControlsStyles() {
        if (exoPlayerView == null || player == null) return;
        updateControllerVisibility();
    }

    // Note: The following methods for live content and button visibility are no longer needed
    // as PlayerView handles controls automatically. Some functionality may need to be 
    // reimplemented using PlayerView's APIs if custom behavior is required.

    private void reLayoutControls() {
        reLayout(exoPlayerView);
    }

    /// returns true is adaptive bitrate shall be used
    public boolean isUsingVideoABR() {
        return videoTrackType == null || "auto".equals(videoTrackType);
    }

    public void setDebug(boolean enableDebug) {
        this.enableDebug = enableDebug;
        refreshDebugState();
    }

    private void refreshDebugState() {
        if (player == null) {
            return;
        }
        if (enableDebug) {
            debugEventLogger = new EventLogger(TAG_EVENT_LOGGER);
            player.addAnalyticsListener(debugEventLogger);
        } else if (debugEventLogger != null) {
            player.removeAnalyticsListener(debugEventLogger);
            debugEventLogger = null;
        }
    }

    public void setViewType(int viewType) {
        exoPlayerView.updateSurfaceView(viewType);
    }

    // Built with the Builder rather than a subclass: DefaultLoadControl's constructors are not stable
    // across Media3 versions, and apps may resolve a newer Media3 than this library compiles against.
    private static DefaultLoadControl buildLoadControl(BufferConfig config, DefaultAllocator allocator) {
        return new DefaultLoadControl.Builder()
                .setAllocator(allocator)
                .setBufferDurationsMs(
                        valueOrDefault(config.getMinBufferMs(), DefaultLoadControl.DEFAULT_MIN_BUFFER_MS),
                        valueOrDefault(config.getMaxBufferMs(), DefaultLoadControl.DEFAULT_MAX_BUFFER_MS),
                        valueOrDefault(config.getBufferForPlaybackMs(), DefaultLoadControl.DEFAULT_BUFFER_FOR_PLAYBACK_MS),
                        valueOrDefault(config.getBufferForPlaybackAfterRebufferMs(), DefaultLoadControl.DEFAULT_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS))
                .setPrioritizeTimeOverSizeThresholds(true)
                .setBackBuffer(
                        valueOrDefault(config.getBackBufferDurationMs(), DefaultLoadControl.DEFAULT_BACK_BUFFER_DURATION_MS),
                        DefaultLoadControl.DEFAULT_RETAIN_BACK_BUFFER_FROM_KEYFRAME)
                .build();
    }

    private static int valueOrDefault(int value, int defaultValue) {
        return value != BufferConfig.Companion.getBufferConfigPropUnsetInt() ? value : defaultValue;
    }

    private static double valueOrDefault(double value, double defaultValue) {
        return value != BufferConfig.Companion.getBufferConfigPropUnsetDouble() ? value : defaultValue;
    }

    // Applies bufferingStrategy on top of DefaultLoadControl. It wraps rather than extends it (see
    // buildLoadControl) and forwards only methods whose signatures match across Media3 1.8-1.10; a
    // LoadControl method that a newer Media3 starts calling would get the interface default instead.
    //
    // One method is deliberately not forwarded: shouldContinuePreloading takes a PlayerId in 1.9+ but
    // not in 1.8, so no single declaration works on both. ExoPlayer only calls it once a preload
    // configuration is set, which nothing here does, and the interface default logs a warning and
    // returns false. Forward it (by reflection, like getAllocator below) if that ever changes.
    private class RNVLoadControl implements LoadControl {
        private final DefaultAllocator allocator = new DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE);
        private final DefaultLoadControl defaultLoadControl;
        private final Runtime runtime = Runtime.getRuntime();
        private final int availableHeapInBytes;
        @Nullable private final Method defaultGetAllocatorForPlayer = findGetAllocatorForPlayer();
        private boolean allocatorLookupFailureLogged = false;

        RNVLoadControl(BufferConfig config) {
            defaultLoadControl = buildLoadControl(config, allocator);
            ActivityManager activityManager = (ActivityManager) themedReactContext.getSystemService(ThemedReactContext.ACTIVITY_SERVICE);
            double maxHeap = valueOrDefault(config.getMaxHeapAllocationPercent(), DEFAULT_MAX_HEAP_ALLOCATION_PERCENT);
            availableHeapInBytes = (int) Math.floor(activityManager.getMemoryClass() * maxHeap * 1024 * 1024);
        }

        @Override
        public boolean shouldContinueLoading(LoadControl.Parameters parameters) {
            if (bufferingStrategy == BufferingStrategy.BufferingStrategyEnum.DisableBuffering) {
                return false;
            } else if (bufferingStrategy == BufferingStrategy.BufferingStrategyEnum.DependingOnMemory) {
                // The goal of this algorithm is to pause video loading (increasing the buffer)
                // when available memory on device become low.
                int loadedBytes = allocator.getTotalBytesAllocated();
                boolean isHeapReached = availableHeapInBytes > 0 && loadedBytes >= availableHeapInBytes;
                if (isHeapReached) {
                    return false;
                }
                long usedMemory = runtime.totalMemory() - runtime.freeMemory();
                long freeMemory = runtime.maxMemory() - usedMemory;
                double minBufferMemoryReservePercent = valueOrDefault(
                        source.getBufferConfig().getMinBufferMemoryReservePercent(),
                        DEFAULT_MIN_BUFFER_MEMORY_RESERVE);
                long reserveMemory = (long) (minBufferMemoryReservePercent * runtime.maxMemory());
                long bufferedMs = parameters.bufferedDurationUs / 1000;
                if (reserveMemory > freeMemory && bufferedMs > 2000) {
                    // We don't have enough memory in reserve so we stop buffering to allow other components to use it instead
                    return false;
                }
                if (runtime.freeMemory() == 0) {
                    DebugLog.w(TAG, "Free memory reached 0, forcing garbage collection");
                    runtime.gc();
                    return false;
                }
            }
            // "default" case or normal case for "DependingOnMemory"
            return defaultLoadControl.shouldContinueLoading(parameters);
        }

        // Media3 1.8 calls getAllocator() and 1.9+ calls getAllocator(PlayerId); both are declared,
        // without @Override, so this compiles against either.
        public Allocator getAllocator() {
            return allocator;
        }

        // On 1.9+ DefaultLoadControl counts buffered bytes per player only through the allocator it
        // hands out here, so returning the raw allocator would silently disable its byte limit. The
        // method does not exist in the Media3 this library compiles against, hence the reflection.
        public Allocator getAllocator(PlayerId playerId) {
            if (defaultGetAllocatorForPlayer != null) {
                try {
                    return (Allocator) defaultGetAllocatorForPlayer.invoke(defaultLoadControl, playerId);
                } catch (ReflectiveOperationException e) {
                    DebugLog.w(TAG, "Falling back to the raw allocator: " + e);
                }
            } else if (!allocatorLookupFailureLogged) {
                // Reaching this method at all means the runtime calls the PlayerId overload, so the
                // lookup should have found it. Not finding it means DefaultLoadControl's byte limit
                // is inactive; say so once rather than silently buffering by time alone.
                allocatorLookupFailureLogged = true;
                DebugLog.w(TAG, "DefaultLoadControl.getAllocator(PlayerId) not found; its buffered byte limit is disabled");
            }
            return allocator;
        }

        // Matched by signature rather than name, so it survives R8 renaming it in minified apps.
        @Nullable
        private Method findGetAllocatorForPlayer() {
            for (Method method : DefaultLoadControl.class.getMethods()) {
                Class<?>[] parameterTypes = method.getParameterTypes();
                if (method.getReturnType() == Allocator.class
                        && parameterTypes.length == 1
                        && parameterTypes[0] == PlayerId.class) {
                    return method;
                }
            }
            return null;
        }

        @Override
        public void onPrepared(PlayerId playerId) {
            defaultLoadControl.onPrepared(playerId);
        }

        @Override
        public void onTracksSelected(LoadControl.Parameters parameters, TrackGroupArray trackGroups, ExoTrackSelection[] trackSelections) {
            defaultLoadControl.onTracksSelected(parameters, trackGroups, trackSelections);
        }

        @Override
        public void onStopped(PlayerId playerId) {
            defaultLoadControl.onStopped(playerId);
        }

        @Override
        public void onReleased(PlayerId playerId) {
            defaultLoadControl.onReleased(playerId);
        }

        @Override
        public long getBackBufferDurationUs(PlayerId playerId) {
            return defaultLoadControl.getBackBufferDurationUs(playerId);
        }

        @Override
        public boolean retainBackBufferFromKeyframe(PlayerId playerId) {
            return defaultLoadControl.retainBackBufferFromKeyframe(playerId);
        }

        @Override
        public boolean shouldStartPlayback(LoadControl.Parameters parameters) {
            return defaultLoadControl.shouldStartPlayback(parameters);
        }
    }

    private void initializePlayer() {
        disableCache = ReactNativeVideoManager.Companion.getInstance().shouldDisableCache(source);
        ReactExoplayerView self = this;
        Activity activity = themedReactContext.getCurrentActivity();
        // This ensures all props have been settled, to avoid async racing conditions.
        Source runningSource = source;
        mainRunnable = () -> {
            if (viewHasDropped && runningSource == source) {
                return;
            }
            try {
                if (runningSource.getUri() == null && !isDaiRequest(runningSource)) {
                    return;
                }

                if (player == null) {
                    // Initialize core configuration and listeners
                    initializePlayerCore(self);
                    pipListenerUnsubscribe = PictureInPictureUtil.addLifecycleEventListener(themedReactContext, this);
                    PictureInPictureUtil.applyAutoEnterEnabled(themedReactContext, pictureInPictureParamsBuilder, this.enterPictureInPictureOnLeave);
                }
                if (!source.isLocalAssetFile() && !source.isAsset() && source.getBufferConfig().getCacheSize() > 0) {
                    RNVSimpleCache.INSTANCE.setSimpleCache(
                            this.getContext(),
                            source.getBufferConfig().getCacheSize()
                    );
                    useCache = true;
                } else {
                    useCache = false;
                }
                if (playerNeedsSource) {
                    // Will force display of shutter view if needed
                    exoPlayerView.invalidateAspectRatio();
                    // DRM session manager creation must be done on a different thread to prevent crashes so we start a new thread
                    ExecutorService es = Executors.newSingleThreadExecutor();
                    es.execute(() -> {
                        // DRM initialization must run on a different thread
                        if (viewHasDropped && runningSource == source) {
                            return;
                        }
                        if (activity == null) {
                            DebugLog.e(TAG, "Failed to initialize Player!, null activity");
                            eventEmitter.onVideoError.invoke("Failed to initialize Player!", new Exception("Current Activity is null!"), "1001");
                            return;
                        }

                        // Initialize handler to run on the main thread
                        activity.runOnUiThread(() -> {
                            if (viewHasDropped && runningSource == source) {
                                return;
                            }
                            try {
                                // Source initialization must run on the main thread
                                initializePlayerSource(runningSource);
                            } catch (Exception ex) {
                                self.playerNeedsSource = true;
                                DebugLog.e(TAG, "Failed to initialize Player! 1");
                                DebugLog.e(TAG, ex.toString());
                                ex.printStackTrace();
                                eventEmitter.onVideoError.invoke(ex.toString(), ex, "1001");
                            }
                        });
                    });
                } else if (runningSource == source) {
                    initializePlayerSource(runningSource);
                }
            } catch (Exception ex) {
                self.playerNeedsSource = true;
                DebugLog.e(TAG, "Failed to initialize Player! 2");
                DebugLog.e(TAG, ex.toString());
                ex.printStackTrace();
                eventEmitter.onVideoError.invoke(ex.toString(), ex, "1001");
            }
        };
        mainHandler.postDelayed(mainRunnable, 1);
    }

    public void getCurrentPosition(Promise promise) {
        if (player != null) {
            float currentPosition = player.getCurrentPosition() / 1000.0f;
            promise.resolve(currentPosition);
        } else {
            promise.reject("PLAYER_NOT_AVAILABLE", "Player is not initialized.");
        }
    }

    private void initializePlayerCore(ReactExoplayerView self) {
        ExoTrackSelection.Factory videoTrackSelectionFactory = new AdaptiveTrackSelection.Factory();
        self.trackSelector = new DefaultTrackSelector(getContext(), videoTrackSelectionFactory);
        self.trackSelector.setParameters(trackSelector.buildUponParameters()
                .setMaxVideoBitrate(maxBitRate == 0 ? Integer.MAX_VALUE : maxBitRate));

        LoadControl loadControl = new RNVLoadControl(source.getBufferConfig());

        long initialBitrate = source.getBufferConfig().getInitialBitrate();
        if (initialBitrate > 0) {
            config.setInitialBitrate(initialBitrate);
            this.bandwidthMeter = config.getBandwidthMeter();
        }

        DefaultRenderersFactory renderersFactory =
                new DefaultRenderersFactory(getContext())
                        .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_OFF)
                        .setEnableDecoderFallback(true)
                        .forceEnableMediaCodecAsynchronousQueueing();

        DefaultMediaSourceFactory mediaSourceFactory;
        
        if (isDaiRequest(source)) {
            mediaSourceFactory = createDaiMediaSourceFactory();
        } else {
            mediaSourceFactory = new DefaultMediaSourceFactory(mediaDataSourceFactory);

            mediaSourceFactory.setLocalAdInsertionComponents(unusedAdTagUri -> adsLoader, exoPlayerView.getPlayerView());
        }

        if (useCache && !disableCache) {
            mediaSourceFactory.setDataSourceFactory(RNVSimpleCache.INSTANCE.getCacheFactory(buildHttpDataSourceFactory(true)));
        }

        player = new ExoPlayer.Builder(getContext(), renderersFactory)
                .setTrackSelector(self.trackSelector)
                .setBandwidthMeter(bandwidthMeter)
                .setLoadControl(loadControl)
                .setMediaSourceFactory(mediaSourceFactory)
                .build();
        ReactNativeVideoManager.Companion.getInstance().onInstanceCreated(instanceId, player);
        refreshDebugState();
        player.addListener(self);
        player.setVolume(muted ? 0.f : audioVolume * 1);
        exoPlayerView.setPlayer(player);

        audioBecomingNoisyReceiver.setListener(self);
        pictureInPictureReceiver.setListener();
        bandwidthMeter.addEventListener(new Handler(), self);
        setPlayWhenReady(!isPaused);
        playerNeedsSource = true;

        PlaybackParameters params = new PlaybackParameters(rate, 1f);
        player.setPlaybackParameters(params);
        changeAudioOutput(this.audioOutput);

        if(showNotificationControls) {
            setupPlaybackService();
        }
    }

    private AdsMediaSource initializeAds(MediaSource videoSource, Source runningSource) {
        AdsProps adProps = runningSource.getAdsProps();
        Uri uri = runningSource.getUri();
        if (adProps != null && uri != null) {
            Uri adTagUrl = adProps.getAdTagUrl();
            if (adTagUrl != null) {
                // Create an AdsLoader.
                ImaAdsLoader.Builder imaLoaderBuilder = new ImaAdsLoader
                        .Builder(themedReactContext)
                        .setAdEventListener(this)
                        .setAdErrorListener(this);

                if (adProps.getAdLanguage() != null) {
                    ImaSdkSettings imaSdkSettings = ImaSdkFactory.getInstance().createImaSdkSettings();
                    imaSdkSettings.setLanguage(adProps.getAdLanguage());
                    imaLoaderBuilder.setImaSdkSettings(imaSdkSettings);
                }
                adsLoader = imaLoaderBuilder.build();
                adsLoader.setPlayer(player);
                if (adsLoader != null) {
                    DefaultMediaSourceFactory mediaSourceFactory = new DefaultMediaSourceFactory(mediaDataSourceFactory)
                            .setLocalAdInsertionComponents(unusedAdTagUri -> adsLoader, exoPlayerView.getPlayerView());
                    DataSpec adTagDataSpec = new DataSpec(adTagUrl);
                    return new AdsMediaSource(videoSource,
                            adTagDataSpec,
                            ImmutableList.of(uri, adTagUrl),
                            mediaSourceFactory, adsLoader, exoPlayerView.getPlayerView());
                }
            }
        }

        return null;
    }

    private DrmSessionManager buildDrmSessionManager(UUID uuid, DRMProps drmProps) throws UnsupportedDrmException {
        if (Util.SDK_INT < 18) {
            return null;
        }

        try {
            // First check if there's a custom DRM manager registered through the plugin system
            DRMManagerSpec drmManager = ReactNativeVideoManager.Companion.getInstance().getDRMManager();
            if (drmManager == null) {
                // If no custom manager is registered, use the default implementation
                drmManager = new DRMManager(buildHttpDataSourceFactory(false));
            }

            DrmSessionManager drmSessionManager = drmManager.buildDrmSessionManager(uuid, drmProps);
            if (drmSessionManager == null) {
                eventEmitter.onVideoError.invoke("Failed to build DRM session manager", new Exception("DRM session manager is null"), "3007");
            }

            // Allow plugins to override the DrmSessionManager
            DrmSessionManager overriddenManager = ReactNativeVideoManager.Companion.getInstance().overrideDrmSessionManager(source, drmSessionManager);
            return overriddenManager != null ? overriddenManager : drmSessionManager;
        } catch (UnsupportedDrmException ex) {
            // Unsupported DRM exceptions are handled by the calling method
            throw ex;
        } catch (Exception ex) {
            // Handle any other exception and emit to JS
            eventEmitter.onVideoError.invoke(ex.toString(), ex, "3006");
            return null;
        }
    }

    private void initializePlayerSource(Source runningSource) {
        if (isDaiRequest(runningSource)) {
            initializeDaiSource(runningSource);
            return;
        }
        
        if (runningSource.getUri() == null) {
            return;
        }
        /// init DRM
        DrmSessionManager drmSessionManager = initializePlayerDrm();
        if (drmSessionManager == null && runningSource.getDrmProps() != null && runningSource.getDrmProps().getDrmType() != null) {
            // Failed to initialize DRM session manager - cannot continue
            DebugLog.e(TAG, "Failed to initialize DRM Session Manager Framework!");
            return;
        }
        // init source to manage ads (external text tracks are now handled in MediaItem)
        MediaSource videoSource = buildMediaSource(runningSource.getUri(),
                runningSource.getExtension(),
                drmSessionManager,
                runningSource.getCropStartMs(),
                runningSource.getCropEndMs());
        MediaSource mediaSourceWithAds = initializeAds(videoSource, runningSource);
        MediaSource mediaSource = Objects.requireNonNullElse(mediaSourceWithAds, videoSource);

        // wait for player to be set
        while (player == null) {
            try {
                wait();
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                DebugLog.e(TAG, ex.toString());
            }
        }

        boolean haveResumePosition = resumeWindow != C.INDEX_UNSET;
        if (haveResumePosition) {
            player.seekTo(resumeWindow, resumePosition);
            player.setMediaSource(mediaSource, false);
        } else if (runningSource.getStartPositionMs() > 0) {
            player.setMediaSource(mediaSource, runningSource.getStartPositionMs());
        } else {
            player.setMediaSource(mediaSource, true);
        }
        player.prepare();
        playerNeedsSource = false;

        reLayoutControls();

        eventEmitter.onVideoLoadStart.invoke();
        loadVideoStarted = true;

        finishPlayerInitialization();
    }

    private DrmSessionManager initializePlayerDrm() {
        DrmSessionManager drmSessionManager = null;
        DRMProps drmProps = source.getDrmProps();
        // need to realign UUID in DRM Props from source
        if (drmProps != null && drmProps.getDrmType() != null) {
            UUID uuid = Util.getDrmUuid(drmProps.getDrmType());
            if (uuid != null) {
                try {
                    DebugLog.d(TAG, "drm buildDrmSessionManager");
                    drmSessionManager = buildDrmSessionManager(uuid, drmProps);
                } catch (UnsupportedDrmException e) {
                    int errorStringId = Util.SDK_INT < 18 ? R.string.error_drm_not_supported
                            : (e.reason == UnsupportedDrmException.REASON_UNSUPPORTED_SCHEME
                            ? R.string.error_drm_unsupported_scheme : R.string.error_drm_unknown);
                    eventEmitter.onVideoError.invoke(getResources().getString(errorStringId), e, "3003");
                }
            }
        }
        return drmSessionManager;
    }

    private void finishPlayerInitialization() {
        // Initializing the playerControlView
        initializePlayerControl();
        setControls(controls);
        applyModifiers();
    }

    private void setupPlaybackService() {
        if (!showNotificationControls || player == null) {
            return;
        }

        playbackServiceConnection = new ServiceConnection() {
            @Override
            public void onServiceConnected(ComponentName name, IBinder service) {
                playbackServiceBinder = (PlaybackServiceBinder) service;

                try {
                    Activity currentActivity = themedReactContext.getCurrentActivity();
                    if (currentActivity != null) {
                        playbackServiceBinder.getService().registerPlayer(player,
                                (Class<Activity>) currentActivity.getClass());
                    } else {
                        // Handle the case where currentActivity is null
                        DebugLog.w(TAG, "Could not register ExoPlayer: currentActivity is null");
                    }
                } catch (Exception e) {
                    DebugLog.e(TAG, "Could not register ExoPlayer: " + e.getMessage());
                }
            }

            @Override
            public void onServiceDisconnected(ComponentName name) {
                try {
                    if (playbackServiceBinder != null) {
                        playbackServiceBinder.getService().unregisterPlayer(player);
                    }
                } catch (Exception ignored) {}

                playbackServiceBinder = null;
            }

            @Override
            public void onNullBinding(ComponentName name) {
                DebugLog.e(TAG, "Could not register ExoPlayer");
            }
        };

        Intent intent = new Intent(themedReactContext, VideoPlaybackService.class);
        intent.setAction(MediaSessionService.SERVICE_INTERFACE);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            themedReactContext.startForegroundService(intent);
        } else {
            themedReactContext.startService(intent);
        }

        int flags;
        if (Build.VERSION.SDK_INT >= 29) {
            flags = Context.BIND_AUTO_CREATE | Context.BIND_INCLUDE_CAPABILITIES;
        } else {
            flags = Context.BIND_AUTO_CREATE;
        }

        themedReactContext.bindService(intent, playbackServiceConnection, flags);
    }

    private void cleanupPlaybackService() {
        ServiceConnection connection = playbackServiceConnection;
        playbackServiceConnection = null;

        try {
            if(player != null && playbackServiceBinder != null) {
                playbackServiceBinder.getService().unregisterPlayer(player);
            }

            if(connection != null) {
                themedReactContext.unbindService(connection);
            }
        } catch(Exception e) {
            DebugLog.w(TAG, "Could not clean up playback service");
        } finally {
            playbackServiceBinder = null;
        }
    }

    private MediaSource buildMediaSource(Uri uri, String overrideExtension, DrmSessionManager drmSessionManager, long cropStartMs, long cropEndMs) {
        if (uri == null) {
            throw new IllegalStateException("Invalid video uri");
        }
        int type;
        if ("rtsp".equals(overrideExtension)) {
            type = CONTENT_TYPE_RTSP;
        } else {
            type = Util.inferContentType(!TextUtils.isEmpty(overrideExtension) ? "." + overrideExtension
                    : uri.getLastPathSegment());
        }
        config.setDisableDisconnectError(this.disableDisconnectError);

        MediaItem.Builder mediaItemBuilder = new MediaItem.Builder()
                .setUri(uri);

        // refresh custom Metadata
        MediaMetadata customMetadata = ConfigurationUtils.buildCustomMetadata(source.getMetadata());
        if (customMetadata != null) {
            mediaItemBuilder.setMediaMetadata(customMetadata);
        }
        
        if (source.getAdsProps() != null) {
            Uri adTagUrl = source.getAdsProps().getAdTagUrl();
            if (adTagUrl != null) {
                mediaItemBuilder.setAdsConfiguration(
                        new MediaItem.AdsConfiguration.Builder(adTagUrl).build()
                );
            }
        }

        MediaItem.LiveConfiguration.Builder liveConfiguration = ConfigurationUtils.getLiveConfiguration(source.getBufferConfig());
        mediaItemBuilder.setLiveConfiguration(liveConfiguration.build());

        MediaSource.Factory mediaSourceFactory;
        DrmSessionManagerProvider drmProvider;
        List<StreamKey> streamKeys = new ArrayList<>();
        if (drmSessionManager != null) {
            drmProvider = ((_mediaItem) -> drmSessionManager);
        } else {
            drmProvider = new DefaultDrmSessionManagerProvider();
        }


        switch (type) {
            case CONTENT_TYPE_SS:
                if(!BuildConfig.USE_EXOPLAYER_SMOOTH_STREAMING) {
                    DebugLog.e("Exo Player Exception", "Smooth Streaming is not enabled!");
                    throw new IllegalStateException("Smooth Streaming is not enabled!");
                }

                mediaSourceFactory = new SsMediaSource.Factory(
                        new DefaultSsChunkSource.Factory(mediaDataSourceFactory),
                        buildDataSourceFactory(false)
                );
                break;
            case CONTENT_TYPE_DASH:
                if(!BuildConfig.USE_EXOPLAYER_DASH) {
                    DebugLog.e("Exo Player Exception", "DASH is not enabled!");
                    throw new IllegalStateException("DASH is not enabled!");
                }

                mediaSourceFactory = new DashMediaSource.Factory(
                        new DefaultDashChunkSource.Factory(mediaDataSourceFactory),
                        buildDataSourceFactory(false)
                );
                break;
            case CONTENT_TYPE_HLS:
                if (!BuildConfig.USE_EXOPLAYER_HLS) {
                    DebugLog.e("Exo Player Exception", "HLS is not enabled!");
                    throw new IllegalStateException("HLS is not enabled!");
                }

                DataSource.Factory dataSourceFactory = mediaDataSourceFactory;

                if (useCache && !disableCache) {
                    dataSourceFactory = RNVSimpleCache.INSTANCE.getCacheFactory(buildHttpDataSourceFactory(true));
                }

                mediaSourceFactory = new HlsMediaSource.Factory(
                        dataSourceFactory
                ).setAllowChunklessPreparation(source.getTextTracksAllowChunklessPreparation());
                break;
            case CONTENT_TYPE_OTHER:
                if ("asset".equals(uri.getScheme())) {
                    try {
                        DataSource.Factory assetDataSourceFactory = DataSourceUtil.buildAssetDataSourceFactory(themedReactContext);
                        mediaSourceFactory = new ProgressiveMediaSource.Factory(assetDataSourceFactory);
                    } catch (Exception e) {
                        throw new IllegalStateException("cannot open input file:" + uri);
                    }
                } else if ("file".equals(uri.getScheme()) ||
                        !useCache) {
                    mediaSourceFactory = new ProgressiveMediaSource.Factory(
                            mediaDataSourceFactory
                    );
                } else {
                    mediaSourceFactory = new ProgressiveMediaSource.Factory(
                            RNVSimpleCache.INSTANCE.getCacheFactory(buildHttpDataSourceFactory(true))
                    );

                }
                break;
            case CONTENT_TYPE_RTSP:
                if (!BuildConfig.USE_EXOPLAYER_RTSP) {
                    DebugLog.e("Exo Player Exception", "RTSP is not enabled!");
                    throw new IllegalStateException("RTSP is not enabled!");
                }

                mediaSourceFactory = new RtspMediaSource.Factory();
                break;
            default: {
                throw new IllegalStateException("Unsupported type: " + type);
            }
        }

        if (cmcdConfigurationFactory != null) {
            mediaSourceFactory = mediaSourceFactory.setCmcdConfigurationFactory(
                    cmcdConfigurationFactory::createCmcdConfiguration
            );
        }

        mediaSourceFactory = Objects.requireNonNullElse(
                ReactNativeVideoManager.Companion.getInstance()
                        .overrideMediaSourceFactory(source, mediaSourceFactory, mediaDataSourceFactory),
                mediaSourceFactory
        );

        mediaItemBuilder.setStreamKeys(streamKeys);

        @Nullable
        final MediaItem.Builder overridenMediaItemBuilder = ReactNativeVideoManager.Companion.getInstance().overrideMediaItemBuilder(source, mediaItemBuilder);

        MediaItem mediaItem = overridenMediaItemBuilder != null
                ? overridenMediaItemBuilder.build()
                : mediaItemBuilder.build();

        MediaSource mediaSource = mediaSourceFactory
                .setDrmSessionManagerProvider(drmProvider)
                .setLoadErrorHandlingPolicy(
                        config.buildLoadErrorHandlingPolicy(source.getMinLoadRetryCount())
                )
                .createMediaSource(mediaItem);

        List<MediaItem.SubtitleConfiguration> subtitleConfigurations = buildSubtitleConfigurations();
        if (subtitleConfigurations != null) {
            mediaSource = mergeSideLoadedTextTracks(mediaSource, subtitleConfigurations);
        }

        if (cropStartMs >= 0 && cropEndMs >= 0) {
            return new ClippingMediaSource(mediaSource, cropStartMs * 1000, cropEndMs * 1000);
        } else if (cropStartMs >= 0) {
            return new ClippingMediaSource(mediaSource, cropStartMs * 1000, TIME_END_OF_SOURCE);
        } else if (cropEndMs >= 0) {
            return new ClippingMediaSource(mediaSource, 0, cropEndMs * 1000);
        }

        return mediaSource;
    }

    @Nullable
    private List<MediaItem.SubtitleConfiguration> buildSubtitleConfigurations() {
        if (source.getSideLoadedTextTracks() == null || source.getSideLoadedTextTracks().getTracks().isEmpty()) {
            return null;
        }

        List<MediaItem.SubtitleConfiguration> subtitleConfigurations = new ArrayList<>();
        int trackIndex = 0;

        for (SideLoadedTextTrack track : source.getSideLoadedTextTracks().getTracks()) {
            try {
                // Create a more descriptive ID that PlayerView can use
                String trackId = SIDE_LOADED_TEXT_TRACK_ID_PREFIX + trackIndex;
                String label = track.getTitle();
                if (label == null || label.isEmpty()) {
                    label = "External " + (trackIndex + 1);
                    if (track.getLanguage() != null && !track.getLanguage().isEmpty()) {
                        label += " (" + track.getLanguage() + ")";
                    }
                }
                
                MediaItem.SubtitleConfiguration.Builder configBuilder = new MediaItem.SubtitleConfiguration.Builder(track.getUri())
                        .setId(trackId)
                        .setMimeType(track.getType())
                        .setLabel(label)
                        .setRoleFlags(C.ROLE_FLAG_SUBTITLE);
                
                // Set language if available
                if (track.getLanguage() != null && !track.getLanguage().isEmpty()) {
                    configBuilder.setLanguage(track.getLanguage());
                }
                
                MediaItem.SubtitleConfiguration subtitleConfiguration = configBuilder.build();
                subtitleConfigurations.add(subtitleConfiguration);
                
                DebugLog.d(TAG, "Created subtitle configuration: " + trackId + " - " + label + " (" + track.getType() + ")");
                trackIndex++;
            } catch (Exception e) {
                DebugLog.e(TAG, "Error creating SubtitleConfiguration for URI " + track.getUri() + ": " + e.getMessage());
            }
        }

        if (!subtitleConfigurations.isEmpty()) {
            DebugLog.d(TAG, "Built " + subtitleConfigurations.size() + " external subtitle configurations");
        }

        return subtitleConfigurations.isEmpty() ? null : subtitleConfigurations;
    }

    /**
     * Merges side-loaded text tracks into the media source, the way Media3's DefaultMediaSourceFactory does.
     * The per-type factories in buildMediaSource (progressive, HLS, DASH, SmoothStreaming, RTSP) ignore
     * MediaItem.subtitleConfigurations, so tracks set only there never reach the player.
     * Each track is parsed into cues during extraction, as Media3 does by default since 1.4. (Media3 also loads
     * such tracks lazily, but that option, ProgressiveMediaSource.Factory#enableLazyLoadingWithSingleTrack, is
     * package-private, so side-loaded files are fetched while the media is prepared.)
     */
    private MediaSource mergeSideLoadedTextTracks(MediaSource mediaSource, List<MediaItem.SubtitleConfiguration> subtitleConfigurations) {
        SubtitleParser.Factory subtitleParserFactory = new DefaultSubtitleParserFactory();
        List<MediaSource> mediaSources = new ArrayList<>();
        mediaSources.add(mediaSource);
        for (MediaItem.SubtitleConfiguration subtitleConfiguration : subtitleConfigurations) {
            Format format = new Format.Builder()
                    .setSampleMimeType(subtitleConfiguration.mimeType)
                    .setLanguage(subtitleConfiguration.language)
                    .setSelectionFlags(subtitleConfiguration.selectionFlags)
                    .setRoleFlags(subtitleConfiguration.roleFlags)
                    .setLabel(subtitleConfiguration.label)
                    .setId(subtitleConfiguration.id)
                    .build();
            if (!subtitleParserFactory.supportsFormat(format)) {
                DebugLog.w(TAG, "Unsupported side-loaded text track type: " + subtitleConfiguration.mimeType);
                continue;
            }
            mediaSources.add(SideLoadedTextTrackSource.create(
                    subtitleConfiguration.uri,
                    format,
                    mediaDataSourceFactory,
                    subtitleParserFactory,
                    config.buildLoadErrorHandlingPolicy(source.getMinLoadRetryCount()),
                    source.getMinLoadRetryCount()
            ));
        }
        return mediaSources.size() == 1 ? mediaSource : new MergingMediaSource(mediaSources.toArray(new MediaSource[0]));
    }

    private void releasePlayer() {
        if (player != null) {
            cleanupPlaybackService();

            updateResumePosition();
            player.release();
            player.removeListener(this);
            PictureInPictureUtil.applyAutoEnterEnabled(themedReactContext, pictureInPictureParamsBuilder, false);
            if (pipListenerUnsubscribe != null) {
                pipListenerUnsubscribe.run();
            }
            trackSelector = null;

            ReactNativeVideoManager.Companion.getInstance().onInstanceRemoved(instanceId, player);
            player = null;
        }

        if (adsLoader != null) {
            adsLoader.release();
            adsLoader = null;
        }

        if (daiAdsLoader != null) {
            daiAdsLoader.release();
            daiAdsLoader = null;
        }

        progressHandler.removeMessages(SHOW_PROGRESS);
        audioBecomingNoisyReceiver.removeListener();
        pictureInPictureReceiver.removeListener();
        bandwidthMeter.removeEventListener(this);

        if (mainHandler != null && mainRunnable != null) {
            mainHandler.removeCallbacks(mainRunnable);
            mainRunnable = null;
        }
    }

    private static class OnAudioFocusChangedListener implements AudioManager.OnAudioFocusChangeListener {
        private final ReactExoplayerView view;
        private final ThemedReactContext themedReactContext;

        private OnAudioFocusChangedListener(ReactExoplayerView view, ThemedReactContext themedReactContext) {
            this.view = view;
            this.themedReactContext = themedReactContext;
        }

        @Override
        public void onAudioFocusChange(int focusChange) {
            Activity activity = themedReactContext.getCurrentActivity();

            switch (focusChange) {
                case AudioManager.AUDIOFOCUS_LOSS:
                    view.hasAudioFocus = false;
                    view.eventEmitter.onAudioFocusChanged.invoke(false);
                    // FIXME this pause can cause issue if content doesn't have pause capability (can happen on live channel)
                    if (activity != null) {
                        activity.runOnUiThread(view::pausePlayback);
                    }
                    view.audioManager.abandonAudioFocus(this);
                    break;
                case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                    view.eventEmitter.onAudioFocusChanged.invoke(false);
                    break;
                case AudioManager.AUDIOFOCUS_GAIN:
                    view.hasAudioFocus = true;
                    view.eventEmitter.onAudioFocusChanged.invoke(true);
                    break;
                default:
                    break;
            }

            if (view.player != null && activity != null) {
                if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
                    // Lower the volume
                    if (!view.muted) {
                        activity.runOnUiThread(() ->
                                view.player.setVolume(view.audioVolume * 0.8f)
                        );
                    }
                } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
                    // Raise it back to normal
                    if (!view.muted) {
                        activity.runOnUiThread(() ->
                                view.player.setVolume(view.audioVolume * 1)
                        );
                    }
                }
            }
        }
    }

    private boolean requestAudioFocus() {
        if (disableFocus || source.getUri() == null || this.hasAudioFocus) {
            return true;
        }
        int result = audioManager.requestAudioFocus(audioFocusChangeListener,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN);
        return result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private void setPlayWhenReady(boolean playWhenReady) {
        if (player == null) {
            return;
        }

        if (playWhenReady) {
            this.hasAudioFocus = requestAudioFocus();
            if (this.hasAudioFocus) {
                player.setPlayWhenReady(true);
            }
        } else {
            player.setPlayWhenReady(false);
        }
    }

    private void resumePlayback() {
        if (player != null) {
            if (!player.getPlayWhenReady()) {
                setPlayWhenReady(true);
            }
            setKeepScreenOn(preventsDisplaySleepDuringVideoPlayback);
        }
    }

    private void pausePlayback() {
        if (player != null) {
            if (player.getPlayWhenReady()) {
                setPlayWhenReady(false);
            }
        }
        setKeepScreenOn(false);
    }

    private void stopPlayback() {
        onStopPlayback();
        releasePlayer();
    }

    private void onStopPlayback() {
        audioManager.abandonAudioFocus(audioFocusChangeListener);
    }

    private void updateResumePosition() {
        // Listener callbacks can still reach this after releasePlayer() has cleared the player (see #4902).
        if (player == null) return;
        resumeWindow = player.getCurrentMediaItemIndex();
        resumePosition = player.isCurrentMediaItemSeekable() ? Math.max(0, player.getCurrentPosition())
                : C.TIME_UNSET;
    }

    private void clearResumePosition() {
        resumeWindow = C.INDEX_UNSET;
        resumePosition = C.TIME_UNSET;
    }

    /**
     * Returns a new DataSource factory.
     *
     * @param useBandwidthMeter Whether to set {@link #bandwidthMeter} as a listener to the new
     *                          DataSource factory.
     * @return A new DataSource factory.
     */
    private DataSource.Factory buildDataSourceFactory(boolean useBandwidthMeter) {
        return DataSourceUtil.getDefaultDataSourceFactory(this.themedReactContext,
                useBandwidthMeter ? bandwidthMeter : null, source.getHeaders());
    }

    /**
     * Returns a new HttpDataSource factory.
     *
     * @param useBandwidthMeter Whether to set {@link #bandwidthMeter} as a listener to the new
     *     DataSource factory.
     * @return A new HttpDataSource factory.
     */
    private HttpDataSource.Factory buildHttpDataSourceFactory(boolean useBandwidthMeter) {
        return DataSourceUtil.getDefaultHttpDataSourceFactory(this.themedReactContext, useBandwidthMeter ? bandwidthMeter : null, source.getHeaders());
    }

    // AudioBecomingNoisyListener implementation
    @Override
    public void onAudioBecomingNoisy() {
        eventEmitter.onVideoAudioBecomingNoisy.invoke();
    }

    // Player.Listener implementation
    @Override
    public void onIsLoadingChanged(boolean isLoading) {
        // Do nothing.
    }

    @Override
    public void onEvents(@NonNull Player player, Player.Events events) {
        if (events.contains(Player.EVENT_PLAYBACK_STATE_CHANGED) || events.contains(Player.EVENT_PLAY_WHEN_READY_CHANGED)) {
            int playbackState = player.getPlaybackState();
            boolean playWhenReady = player.getPlayWhenReady();
            String text = "onStateChanged: playWhenReady=" + playWhenReady + ", playbackState=";
            eventEmitter.onPlaybackRateChange.invoke(playWhenReady && playbackState == ExoPlayer.STATE_READY ? 1.0f : 0.0f);
            switch (playbackState) {
                case Player.STATE_IDLE:
                    text += "idle";
                    eventEmitter.onVideoIdle.invoke();
                    clearProgressMessageHandler();
                    if (!player.getPlayWhenReady()) {
                        setKeepScreenOn(false);
                    }
                    break;
                case Player.STATE_BUFFERING:
                    text += "buffering";
                    onBuffering(true);
                    clearProgressMessageHandler();
                    setKeepScreenOn(preventsDisplaySleepDuringVideoPlayback);
                    break;
                case Player.STATE_READY:
                    text += "ready";
                    hasVideoEnded = false;
                    eventEmitter.onReadyForDisplay.invoke();
                    onBuffering(false);
                    clearProgressMessageHandler(); // ensure there is no other message
                    startProgressHandler();
                    videoLoaded();
                    if (selectTrackWhenReady && isUsingContentResolution) {
                        selectTrackWhenReady = false;
                        setSelectedTrack(C.TRACK_TYPE_VIDEO, videoTrackType, videoTrackValue);
                    }
                    // Setting the visibility for the player controls
                    if (exoPlayerView != null) {
                        exoPlayerView.showController();
                    }
                    setKeepScreenOn(preventsDisplaySleepDuringVideoPlayback);
                    break;
                case Player.STATE_ENDED:
                    text += "ended";
                    updateProgress();
                    if (!hasVideoEnded) {
                        hasVideoEnded = true;
                        eventEmitter.onVideoEnd.invoke();
                    }
                    onStopPlayback();
                    setKeepScreenOn(false);
                    break;
                default:
                    text += "unknown";
                    break;
            }
            DebugLog.d(TAG, text);
        }
    }

    private void startProgressHandler() {
        progressHandler.sendEmptyMessage(SHOW_PROGRESS);
    }

    /**
     *  The progress message handler will duplicate recursions of the onProgressMessage handler
     *  on change of player state from any state to STATE_READY with playWhenReady is true (when
     *  the video is not paused). This clears all existing messages.
     */
    private void clearProgressMessageHandler() {
        progressHandler.removeMessages(SHOW_PROGRESS);
    }

    private void videoLoaded() {
        // player can be null here: ListenerSet posts onEvents() on the main
        // looper, and if the view is unmounted (releasePlayer() nulls player)
        // before that posted message is dispatched, this fires against an
        // already-released player. Most visible in feed-style UIs that
        // mount/unmount <Video> on scroll or key-remount on source change.
        // Fixes #4902.
        if (player == null) return;
        if (!isPlayingAd() && loadVideoStarted) {
            loadVideoStarted = false;
            if (audioTrackType != null) {
                setSelectedAudioTrack(audioTrackType, audioTrackValue);
            }
            if (videoTrackType != null) {
                setSelectedVideoTrack(videoTrackType, videoTrackValue);
            }
            if (textTrackType != null) {
                setSelectedTextTrack(textTrackType, textTrackValue);
            }
            Format videoFormat = player.getVideoFormat();
            boolean isRotatedContent = videoFormat != null && (videoFormat.rotationDegrees == 90 || videoFormat.rotationDegrees == 270);
            int width = videoFormat != null ? (isRotatedContent ? videoFormat.height : videoFormat.width) : 0;
            int height = videoFormat != null ? (isRotatedContent ? videoFormat.width : videoFormat.height) : 0;
            String trackId = videoFormat != null ? videoFormat.id : null;

            // Properties that must be accessed on the main thread
            long duration = player.getDuration();
            long currentPosition = player.getCurrentPosition();
            ArrayList<Track> audioTracks = getAudioTrackInfo();
            ArrayList<Track> textTracks  = getTextTrackInfo();

            if (source.getContentStartTime() != -1) {
                ExecutorService es = Executors.newSingleThreadExecutor();
                es.execute(() -> {
                    try {
                        // To prevent ANRs caused by getVideoTrackInfo we run this on a different thread and notify the player only when we're done
                        final ArrayList<VideoTrack> manifestTracks = getVideoTrackInfoFromManifest();
                        // The rest reads the player and updates views, so it goes back to the main thread.
                        mainHandler.post(() -> {
                            if (player == null) return;
                            ArrayList<VideoTrack> videoTracks = manifestTracks;
                            if (videoTracks != null) {
                                isUsingContentResolution = true;
                                markSelectedVideoTrack(videoTracks, getTrackRendererIndex(C.TRACK_TYPE_VIDEO));
                            } else {
                                // No representation matches contentStartTime (a VOD manifest, for example):
                                // report the player's own tracks, as without contentStartTime.
                                videoTracks = getVideoTrackInfo();
                            }
                            eventEmitter.onVideoLoad.invoke(duration, currentPosition, width, height,
                                    audioTracks, textTracks, videoTracks, trackId);

                            updateSubtitleButtonVisibility();
                        });
                    } finally {
                        es.shutdown();
                    }
                });
                return;
            }

            ArrayList<VideoTrack> videoTracks = getVideoTrackInfo();

            eventEmitter.onVideoLoad.invoke(duration, currentPosition, width, height,
                    audioTracks, textTracks, videoTracks, trackId);

            updateSubtitleButtonVisibility();
            refreshControlsStyles();
        }
    }

    private static boolean isTrackSelected(TrackSelection selection, TrackGroup group,
                                           int trackIndex){
        return selection != null && selection.getTrackGroup() == group
                && selection.indexOf( trackIndex ) != C.INDEX_UNSET;
    }

    private ArrayList<Track> getAudioTrackInfo() {
        ArrayList<Track> audioTracks = new ArrayList<>();
        if (trackSelector == null) {
            return audioTracks;
        }

        MappingTrackSelector.MappedTrackInfo info = trackSelector.getCurrentMappedTrackInfo();
        int index = getTrackRendererIndex(C.TRACK_TYPE_AUDIO);
        if (info == null || index == C.INDEX_UNSET) {
            return audioTracks;
        }
        TrackGroupArray groups = info.getTrackGroups(index);
        TrackSelectionArray selectionArray = player.getCurrentTrackSelections();
        TrackSelection selection = selectionArray.get(index);


        for (int groupIndex = 0; groupIndex < groups.length; ++groupIndex) {
            TrackGroup group = groups.get(groupIndex);
            Format format = group.getFormat(0);
            
            // Check if this specific group is the currently selected one
            boolean isSelected = false;
            if (selection != null && selection.getTrackGroup() == group) {
                isSelected = true;
            }
            
            Track audioTrack = exoplayerTrackToGenericTrack(format, groupIndex, selection, group);
            audioTrack.setBitrate(format.bitrate == Format.NO_VALUE ? 0 : format.bitrate);
            audioTrack.setSelected(isSelected);
            audioTracks.add(audioTrack);
        }
        
        return audioTracks;
    }

    private VideoTrack exoplayerVideoTrackToGenericVideoTrack(Format format, int trackIndex) {
        VideoTrack videoTrack = new VideoTrack();
        videoTrack.setWidth(format.width == Format.NO_VALUE ? 0 : format.width);
        videoTrack.setHeight(format.height == Format.NO_VALUE ? 0 : format.height);
        videoTrack.setBitrate(format.bitrate == Format.NO_VALUE ? 0 : format.bitrate);
        videoTrack.setRotation(format.rotationDegrees);
        if (format.codecs != null) videoTrack.setCodecs(format.codecs);
        videoTrack.setTrackId(format.id == null ? String.valueOf(trackIndex) : format.id);
        videoTrack.setIndex(trackIndex);
        return videoTrack;
    }

    private ArrayList<VideoTrack> getVideoTrackInfo() {
        ArrayList<VideoTrack> videoTracks = new ArrayList<>();
        if (trackSelector == null) {
            // Likely player is unmounting so no video tracks are available anymore
            return videoTracks;
        }
        MappingTrackSelector.MappedTrackInfo info = trackSelector.getCurrentMappedTrackInfo();
        int index = getTrackRendererIndex(C.TRACK_TYPE_VIDEO);
        if (info == null || index == C.INDEX_UNSET) {
            return videoTracks;
        }

        TrackGroupArray groups = info.getTrackGroups(index);
        for (int i = 0; i < groups.length; ++i) {
            TrackGroup group = groups.get(i);

            for (int trackIndex = 0; trackIndex < group.length; trackIndex++) {
                Format format = group.getFormat(trackIndex);
                if (isFormatSupported(format)) {
                    VideoTrack videoTrack = exoplayerVideoTrackToGenericVideoTrack(format, trackIndex);
                    videoTracks.add(videoTrack);
                }
            }
        }
        markSelectedVideoTrack(videoTracks, index);
        return videoTracks;
    }

    /**
     * Sets `selected` on the video track that is playing, as the docs say. Membership of the track
     * selection does not tell that: on an adaptive stream the selection holds every rendition, so
     * the rendition comes from the renderer's current format, and from the selection's current
     * format until the first frame. The formats are compared with what the tracks report, because
     * the renderer's format can be a copy with more fields filled in.
     */
    private void markSelectedVideoTrack(List<VideoTrack> videoTracks, int videoRendererIndex) {
        if (player == null || videoTracks.isEmpty()) {
            return;
        }
        Format selectionFormat = null;
        if (videoRendererIndex != C.INDEX_UNSET) {
            TrackSelection selection = player.getCurrentTrackSelections().get(videoRendererIndex);
            if (selection instanceof ExoTrackSelection) {
                selectionFormat = ((ExoTrackSelection) selection).getSelectedFormat();
            }
        }
        for (Format active : new Format[] { player.getVideoFormat(), selectionFormat }) {
            VideoTrack playing = findVideoTrack(videoTracks, active);
            if (playing != null) {
                playing.setSelected(true);
                return;
            }
        }
    }

    private static VideoTrack findVideoTrack(List<VideoTrack> videoTracks, Format format) {
        if (format == null) {
            return null;
        }
        int width = format.width == Format.NO_VALUE ? 0 : format.width;
        int height = format.height == Format.NO_VALUE ? 0 : format.height;
        int bitrate = format.bitrate == Format.NO_VALUE ? 0 : format.bitrate;
        for (VideoTrack track : videoTracks) {
            if (format.id != null && format.id.equals(track.getTrackId())
                    && track.getWidth() == width && track.getHeight() == height) {
                return track;
            }
        }
        for (VideoTrack track : videoTracks) {
            if (track.getWidth() == width && track.getHeight() == height && track.getBitrate() == bitrate) {
                return track;
            }
        }
        for (VideoTrack track : videoTracks) {
            if (format.id != null && format.id.equals(track.getTrackId())) {
                return track;
            }
        }
        return videoTracks.size() == 1 ? videoTracks.get(0) : null;
    }

    @WorkerThread
    private ArrayList<VideoTrack> getVideoTrackInfoFromManifest() {
        return this.getVideoTrackInfoFromManifest(0);
    }

    // We need retry count to in case where minefest request fails from poor network conditions
    @WorkerThread
    private ArrayList<VideoTrack> getVideoTrackInfoFromManifest(int retryCount) {
        ExecutorService es = Executors.newSingleThreadExecutor();
        final DataSource dataSource = this.mediaDataSourceFactory.createDataSource();
        final Uri sourceUri = source.getUri();
        final long startTime = source.getContentStartTime() * 1000 - 100; // s -> ms with 100ms offset

        Future<ArrayList<VideoTrack>> result = es.submit(new Callable() {
            final DataSource ds = dataSource;
            final Uri uri = sourceUri;
            final long startTimeUs = startTime * 1000; // ms -> us

            public ArrayList<VideoTrack> call() {
                ArrayList<VideoTrack> videoTracks = new ArrayList<>();
                try  {
                    DashManifest manifest = DashUtil.loadManifest(this.ds, this.uri);
                    int periodCount = manifest.getPeriodCount();
                    for (int i = 0; i < periodCount; i++) {
                        Period period = manifest.getPeriod(i);
                        for (int adaptationIndex = 0; adaptationIndex < period.adaptationSets.size(); adaptationIndex++) {
                            AdaptationSet adaptation = period.adaptationSets.get(adaptationIndex);
                            if (adaptation.type != C.TRACK_TYPE_VIDEO) {
                                continue;
                            }
                            boolean hasFoundContentPeriod = false;
                            for (int representationIndex = 0; representationIndex < adaptation.representations.size(); representationIndex++) {
                                Representation representation = adaptation.representations.get(representationIndex);
                                Format format = representation.format;
                                if (isFormatSupported(format)) {
                                    if (representation.presentationTimeOffsetUs <= startTimeUs) {
                                        break;
                                    }
                                    hasFoundContentPeriod = true;
                                    VideoTrack videoTrack = exoplayerVideoTrackToGenericVideoTrack(format, representationIndex);
                                    videoTracks.add(videoTrack);
                                }
                            }
                            if (hasFoundContentPeriod) {
                                return videoTracks;
                            }
                        }
                    }
                } catch (Exception e) {
                    DebugLog.w(TAG, "error in getVideoTrackInfoFromManifest:" + e.getMessage());
                }
                return null;
            }
        });

        try {
            ArrayList<VideoTrack> results = result.get(3000, TimeUnit.MILLISECONDS);
            if (results == null && retryCount < 1) {
                return this.getVideoTrackInfoFromManifest(retryCount + 1);
            }
            return results;
        } catch (Exception e) {
            DebugLog.w(TAG, "error in getVideoTrackInfoFromManifest handling request:" + e.getMessage());
        } finally {
            result.cancel(true);
            es.shutdownNow();
        }

        return null;
    }

    /**
     * True for a side-loaded text track. MergingMediaSource prefixes the id of every format it merges
     * with the index of its source ("1:external-subtitle-0"), so the id is matched after that prefix.
     */
    private static boolean isSideLoadedTextTrack(Format format) {
        if (format.id == null) return false;
        int idStart = format.id.indexOf(':') + 1;
        return format.id.startsWith(SIDE_LOADED_TEXT_TRACK_ID_PREFIX, idStart);
    }

    /**
     * The type to report for a track. A text track parsed during extraction (side-loaded tracks, and
     * in-stream ones since Media3 1.4) has the sample type application/x-media3-cues, and its original
     * type (for example text/vtt) moves to codecs; report the original, the type the app passed in.
     */
    @Nullable
    private static String reportedMimeType(Format format) {
        if (MimeTypes.APPLICATION_MEDIA3_CUES.equals(format.sampleMimeType) && format.codecs != null) {
            return format.codecs;
        }
        return format.sampleMimeType;
    }

    private Track exoplayerTrackToGenericTrack(Format format, int trackIndex, TrackSelection selection, TrackGroup group) {
        Track track = new Track();
        track.setIndex(trackIndex);
        String mimeType = reportedMimeType(format);
        if (mimeType != null) track.setMimeType(mimeType);
        if (format.language != null) track.setLanguage(format.language);
        if (format.label != null) track.setTitle(format.label);
        track.setSelected(isTrackSelected(selection, group, trackIndex));
        return track;
    }

    private ArrayList<Track> getTextTrackInfo() {
        ArrayList<Track> textTracks = new ArrayList<>();
        if (trackSelector == null) {
            return textTracks;
        }
        
        MappingTrackSelector.MappedTrackInfo info = trackSelector.getCurrentMappedTrackInfo();
        int index = getTrackRendererIndex(C.TRACK_TYPE_TEXT);
        if (info == null || index == C.INDEX_UNSET) {
            return textTracks;
        }
        
        TrackSelectionArray selectionArray = player.getCurrentTrackSelections();
        TrackSelection selection = selectionArray.get(index);
        TrackGroupArray groups = info.getTrackGroups(index);

        for (int groupIndex = 0; groupIndex < groups.length; ++groupIndex) {
            TrackGroup group = groups.get(groupIndex);
            for (int trackIndex = 0; trackIndex < group.length; trackIndex++) {
                Format format = group.getFormat(trackIndex);
                Track textTrack = exoplayerTrackToGenericTrack(format, trackIndex, selection, group);
                
                boolean isExternal = isSideLoadedTextTrack(format);
                boolean isSelected = isTrackSelected(selection, group, trackIndex);
                
                textTrack.setIndex(textTracks.size());
                
                if (textTrack.getTitle() == null || textTrack.getTitle().isEmpty()) {
                    if (isExternal) {
                        textTrack.setTitle("External " + (trackIndex + 1));
                    } else {
                        textTrack.setTitle("Track " + (textTracks.size() + 1));
                    }
                }
                
                textTracks.add(textTrack);
            }
        }
        return textTracks;
    }

    private ArrayList<Track> getBasicAudioTrackInfo() {
        ArrayList<Track> tracks = new ArrayList<>();
        if (trackSelector == null) {
            return tracks;
        }

        MappingTrackSelector.MappedTrackInfo info = trackSelector.getCurrentMappedTrackInfo();
        int index = getTrackRendererIndex(C.TRACK_TYPE_AUDIO);
        if (info == null || index == C.INDEX_UNSET) {
            return tracks;
        }

        TrackGroupArray groups = info.getTrackGroups(index);
        TrackSelectionArray selectionArray = player.getCurrentTrackSelections();
        TrackSelection selection = selectionArray.get(index);

        for (int groupIndex = 0; groupIndex < groups.length; ++groupIndex) {
            TrackGroup group = groups.get(groupIndex);
            Format format = group.getFormat(0);

            Track track = new Track();
            track.setIndex(groupIndex);
            track.setLanguage(format.language != null ? format.language : "unknown");
            track.setTitle(format.label != null ? format.label : "Track " + (groupIndex + 1));
            // Report the actual selection state so JS stays in sync with the native picker
            track.setSelected(selection != null && selection.getTrackGroup() == group);
            if (format.sampleMimeType != null) track.setMimeType(format.sampleMimeType);
            track.setBitrate(format.bitrate == Format.NO_VALUE ? 0 : format.bitrate);

            tracks.add(track);
        }

        DebugLog.d(TAG, "getBasicAudioTrackInfo: returning " + tracks.size() + " audio tracks");
        return tracks;
    }

    private ArrayList<Track> getBasicTextTrackInfo() {
        ArrayList<Track> textTracks = new ArrayList<>();
        if (trackSelector == null) {
            return textTracks;
        }
        
        MappingTrackSelector.MappedTrackInfo info = trackSelector.getCurrentMappedTrackInfo();
        int index = getTrackRendererIndex(C.TRACK_TYPE_TEXT);
        if (info == null || index == C.INDEX_UNSET) {
            return textTracks;
        }
        
        TrackGroupArray groups = info.getTrackGroups(index);
        TrackSelectionArray selectionArray = player.getCurrentTrackSelections();
        TrackSelection selection = selectionArray.get(index);

        for (int groupIndex = 0; groupIndex < groups.length; ++groupIndex) {
            TrackGroup group = groups.get(groupIndex);
            for (int trackIndex = 0; trackIndex < group.length; trackIndex++) {
                Format format = group.getFormat(trackIndex);

                Track textTrack = new Track();
                textTrack.setIndex(textTracks.size());
                String mimeType = reportedMimeType(format);
                if (mimeType != null) textTrack.setMimeType(mimeType);
                if (format.language != null) textTrack.setLanguage(format.language);

                boolean isExternal = isSideLoadedTextTrack(format);

                if (format.label != null && !format.label.isEmpty()) {
                    textTrack.setTitle(format.label);
                } else if (isExternal) {
                    textTrack.setTitle("External " + (trackIndex + 1));
                } else {
                    textTrack.setTitle("Track " + (textTracks.size() + 1));
                }

                // Report the actual selection state so JS stays in sync with the native picker (#4918)
                textTrack.setSelected(isTrackSelected(selection, group, trackIndex));
                textTracks.add(textTrack);
            }
        }
        return textTracks;
    }

    private void onBuffering(boolean buffering) {
        if (isBuffering == buffering) {
            return;
        }

        if (isPaused && isSeeking && !buffering) {
            // Player events are delivered asynchronously, so this can run after releasePlayer()
            // has already set `player` to null.
            if (player != null) {
                eventEmitter.onVideoSeek.invoke(player.getCurrentPosition(), seekPosition);
            }
            isSeeking = false;
        }

        isBuffering = buffering;
        eventEmitter.onVideoBuffer.invoke(buffering);
    }

    @Override
    public void onPositionDiscontinuity(@NonNull Player.PositionInfo oldPosition, @NonNull Player.PositionInfo newPosition, @Player.DiscontinuityReason int reason) {
        if (reason == Player.DISCONTINUITY_REASON_SEEK) {
            isSeeking = true;
            seekPosition = newPosition.positionMs;
            if (isUsingContentResolution) {
                // We need to update the selected track to make sure that it still matches user selection if track list has changed in this period
                setSelectedTrack(C.TRACK_TYPE_VIDEO, videoTrackType, videoTrackValue);
            }
        }

        if (playerNeedsSource) {
            // This will only occur if the user has performed a seek whilst in the error state. Update the
            // resume position so that if the user then retries, playback will resume from the position to
            // which they seeked.
            updateResumePosition();
        }
        if (isUsingContentResolution) {
            // Discontinuity events might have a different track list so we update the selected track
            setSelectedTrack(C.TRACK_TYPE_VIDEO, videoTrackType, videoTrackValue);
            selectTrackWhenReady = true;
        }
        // When repeat is turned on, reaching the end of the video will not cause a state change
        // so we need to explicitly detect it.
        if (reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION
                && player.getRepeatMode() == Player.REPEAT_MODE_ONE) {
            updateProgress();
            if (!hasVideoEnded) {
                hasVideoEnded = true;
                eventEmitter.onVideoEnd.invoke();
            }
        }
    }

    @Override
    public void onTimelineChanged(@NonNull Timeline timeline, int reason) {
        // Do nothing.
    }

    @Override
    public void onTracksChanged(@NonNull Tracks tracks) {
        DebugLog.d(TAG, "onTracksChanged called - updating track information, controls=" + controls);
        
        if (controls) {
            ArrayList<Track> textTracks = getBasicTextTrackInfo();
            ArrayList<Track> audioTracks = getBasicAudioTrackInfo(); 
            ArrayList<VideoTrack> videoTracks = getVideoTrackInfo();
            
            eventEmitter.onTextTracks.invoke(textTracks);
            eventEmitter.onAudioTracks.invoke(audioTracks);
            eventEmitter.onVideoTracks.invoke(videoTracks);
        } else {
            ArrayList<Track> textTracks = getTextTrackInfo();
            ArrayList<Track> audioTracks = getAudioTrackInfo();
            ArrayList<VideoTrack> videoTracks = getVideoTrackInfo();
            
            eventEmitter.onTextTracks.invoke(textTracks);
            eventEmitter.onAudioTracks.invoke(audioTracks);
            eventEmitter.onVideoTracks.invoke(videoTracks);
            int selectedAudioTracks = 0;
            for (Track track : audioTracks) {
                if (track.isSelected()) {
                    selectedAudioTracks++;
                }
            }
        }
        
        updateSubtitleButtonVisibility();
    }
    
    
    private boolean hasBuiltInTextTracks() {
        if (player == null || trackSelector == null) return false;
        
        MappingTrackSelector.MappedTrackInfo info = trackSelector.getCurrentMappedTrackInfo();
        if (info == null) return false;
        
        int textRendererIndex = getTrackRendererIndex(C.TRACK_TYPE_TEXT);
        if (textRendererIndex == C.INDEX_UNSET) return false;
        
        TrackGroupArray groups = info.getTrackGroups(textRendererIndex);
        
        // Check if any groups have tracks that are NOT external subtitles
        for (int i = 0; i < groups.length; i++) {
            TrackGroup group = groups.get(i);
            for (int j = 0; j < group.length; j++) {
                Format format = group.getFormat(j);
                if (!isSideLoadedTextTrack(format)) {
                    return true;
                }
            }
        }
        
        return false;
    }

    private void updateSubtitleButtonVisibility() {
        if (exoPlayerView == null) return;
        
        boolean hasTextTracks = (source.getSideLoadedTextTracks() != null && 
                                !source.getSideLoadedTextTracks().getTracks().isEmpty()) ||
                               hasBuiltInTextTracks();
        
        exoPlayerView.setShowSubtitleButton(hasTextTracks);
    }

    @Override
    public void onPlaybackParametersChanged(PlaybackParameters params) {
        eventEmitter.onPlaybackRateChange.invoke(params.speed);
    }

    @Override
    public void onVolumeChanged(float volume) {
        eventEmitter.onVolumeChange.invoke(volume);
    }

    @Override
    public void onIsPlayingChanged(boolean isPlaying) {
        if (isPlaying && isSeeking) {
            eventEmitter.onVideoSeek.invoke(player.getCurrentPosition(), seekPosition);
        }
        PictureInPictureUtil.applyPlayingStatus(themedReactContext, pictureInPictureParamsBuilder, pictureInPictureReceiver, !isPlaying);
        eventEmitter.onVideoPlaybackStateChanged.invoke(isPlaying, isSeeking);

        if (isPlaying) {
            isSeeking = false;
        }
    }

    @Override
    public void onPlayerError(@NonNull PlaybackException e) {
        String errorString = "ExoPlaybackException: " + PlaybackException.getErrorCodeName(e.errorCode);
        String errorCode = "2" + e.errorCode;
        switch(e.errorCode) {
            case PlaybackException.ERROR_CODE_DRM_DEVICE_REVOKED:
            case PlaybackException.ERROR_CODE_DRM_LICENSE_ACQUISITION_FAILED:
            case PlaybackException.ERROR_CODE_DRM_PROVISIONING_FAILED:
            case PlaybackException.ERROR_CODE_DRM_SYSTEM_ERROR:
            case PlaybackException.ERROR_CODE_DRM_UNSPECIFIED:
                if (!hasDrmFailed) {
                    // When DRM fails to reach the app level certificate server it will fail with a source error so we assume that it is DRM related and try one more time
                    hasDrmFailed = true;
                    playerNeedsSource = true;
                    updateResumePosition();
                    initializePlayer();
                    setPlayWhenReady(true);
                    return;
                }
                break;
            default:
                break;
        }
        eventEmitter.onVideoError.invoke(errorString, e, errorCode);
        playerNeedsSource = true;
        if (isBehindLiveWindow(e)) {
            clearResumePosition();
            if (player != null) {
                player.seekToDefaultPosition();
                player.prepare();
            }
        } else {
            updateResumePosition();
        }
    }

    private static boolean isBehindLiveWindow(PlaybackException e) {
        return e.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW;
    }

    public int getTrackRendererIndex(int trackType) {
        if (player != null) {
            int rendererCount = player.getRendererCount();
            for (int rendererIndex = 0; rendererIndex < rendererCount; rendererIndex++) {
                if (player.getRendererType(rendererIndex) == trackType) {
                    return rendererIndex;
                }
            }
        }
        return C.INDEX_UNSET;
    }

    @Override
    public void onMetadata(@NonNull Metadata metadata) {
        ArrayList<TimedMetadata> metadataArray = new ArrayList<>();
        for (int i = 0; i < metadata.length(); i++) {
            Metadata.Entry entry = metadata.get(i);

            if (entry instanceof Id3Frame) {
                Id3Frame frame = (Id3Frame) metadata.get(i);

                String value = "";

                if (frame instanceof TextInformationFrame) {
                    TextInformationFrame txxxFrame = (TextInformationFrame) frame;
                    value = txxxFrame.value;
                }
                TimedMetadata timedMetadata = new TimedMetadata(frame.id, value);
                metadataArray.add(timedMetadata);
            } else if (entry instanceof EventMessage) {
                EventMessage eventMessage = (EventMessage) entry;
                TimedMetadata timedMetadata = new TimedMetadata(eventMessage.schemeIdUri, eventMessage.value);
                metadataArray.add(timedMetadata);
            } else {
                DebugLog.d(TAG, "unhandled metadata " + entry);
            }
        }
        eventEmitter.onTimedMetadata.invoke(metadataArray);
    }

    public void onCues(CueGroup cueGroup) {
        if (!cueGroup.cues.isEmpty() && cueGroup.cues.get(0).text != null) {
            String subtitleText = cueGroup.cues.get(0).text.toString();
            eventEmitter.onTextTrackDataChanged.invoke(subtitleText);
        }
    }

    public void setSrc(Source source) {
        if (source.getUri() != null || isDaiRequest(source)) {
            clearResumePosition();
            boolean isSourceEqual = source.isEquals(this.source);
            hasDrmFailed = false;
            this.source = source;
            final DataSource.Factory tmpMediaDataSourceFactory =
                    DataSourceUtil.getDefaultDataSourceFactory(this.themedReactContext, bandwidthMeter,
                            source.getHeaders());

            @Nullable
            final DataSource.Factory overriddenMediaDataSourceFactory = ReactNativeVideoManager.Companion.getInstance().overrideMediaDataSourceFactory(source, tmpMediaDataSourceFactory);

            this.mediaDataSourceFactory = Objects.requireNonNullElse(overriddenMediaDataSourceFactory, tmpMediaDataSourceFactory);

            if (source.getCmcdProps() != null) {
                CMCDConfig cmcdConfig = new CMCDConfig(source.getCmcdProps());
                CmcdConfiguration.Factory factory = cmcdConfig.toCmcdConfigurationFactory();
                this.setCmcdConfigurationFactory(factory);
            } else {
                this.setCmcdConfigurationFactory(null);
            }

            if (!isSourceEqual) {
                hasVideoEnded = false;
                playerNeedsSource = true;
                initializePlayer();
            }
        } else {
            clearSrc();
        }
    }
    public void clearSrc() {
        if (source.getUri() != null) {
            if (player != null) {
                player.stop();
                player.clearMediaItems();
            }
        }

        this.source = new Source();
        this.mediaDataSourceFactory = null;
        clearResumePosition();
    }

    public void setProgressUpdateInterval(final float progressUpdateInterval) {
        mProgressUpdateInterval = progressUpdateInterval;
    }

    public void setReportBandwidth(boolean reportBandwidth) {
        mReportBandwidth = reportBandwidth;
    }

    public void setResizeModeModifier(@ResizeMode.Mode int resizeMode) {
        if (exoPlayerView != null) {
            exoPlayerView.setResizeMode(resizeMode);
        }
    }

    private void applyModifiers() {
        setRepeatModifier(repeat);
        setMutedModifier(muted);
    }

    public void setRepeatModifier(boolean repeat) {
        if (player != null) {
            if (repeat) {
                player.setRepeatMode(Player.REPEAT_MODE_ONE);
            } else {
                player.setRepeatMode(Player.REPEAT_MODE_OFF);
            }
        }
        this.repeat = repeat;
    }

    public void setPreventsDisplaySleepDuringVideoPlayback(boolean preventsDisplaySleepDuringVideoPlayback) {
        this.preventsDisplaySleepDuringVideoPlayback = preventsDisplaySleepDuringVideoPlayback;
    }

    public void disableTrack(int rendererIndex) {
        if (trackSelector == null) return;
        
        DefaultTrackSelector.Parameters disableParameters = trackSelector.getParameters()
                .buildUpon()
                .setRendererDisabled(rendererIndex, true)
                .build();
        trackSelector.setParameters(disableParameters);
    }

    private void selectTextTrackInternal(String type, String value) {
        if (player == null || trackSelector == null) return;
        
        DebugLog.d(TAG, "selectTextTrackInternal: type=" + type + ", value=" + value);
        
        DefaultTrackSelector.Parameters.Builder parametersBuilder = trackSelector.getParameters().buildUpon();
        
        if ("disabled".equals(type) || value == null) {
            parametersBuilder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true);
        } else {
            parametersBuilder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false);
            
            parametersBuilder.clearOverridesOfType(C.TRACK_TYPE_TEXT);
            
            MappingTrackSelector.MappedTrackInfo info = trackSelector.getCurrentMappedTrackInfo();
            if (info != null) {
                int textRendererIndex = getTrackRendererIndex(C.TRACK_TYPE_TEXT);
                if (textRendererIndex != C.INDEX_UNSET) {
                    TrackGroupArray groups = info.getTrackGroups(textRendererIndex);
                    boolean trackFound = false;
                    // "index" counts the way getTextTrackInfo numbers the tracks reported
                    // to JS: a flat position across all groups and their tracks. Comparing
                    // against trackIndex (the position inside a group) only ever matched 0,
                    // because text tracks are typically one group per track.
                    int flatIndex = 0;
                    
                    for (int groupIndex = 0; groupIndex < groups.length; groupIndex++) {
                        TrackGroup group = groups.get(groupIndex);
                        for (int trackIndex = 0; trackIndex < group.length; trackIndex++, flatIndex++) {
                            Format format = group.getFormat(trackIndex);
                            
                            boolean isMatch = false;
                            if ("language".equals(type) && format.language != null && format.language.equals(value)) {
                                isMatch = true;
                            } else if ("title".equals(type) && format.label != null && format.label.equals(value)) {
                                isMatch = true;
                            } else if ("index".equals(type)) {
                                int targetIndex = ReactBridgeUtils.safeParseInt(value, -1);
                                if (targetIndex == flatIndex) {
                                    isMatch = true;
                                }
                            }
                            
                            if (isMatch) {
                                TrackSelectionOverride override = new TrackSelectionOverride(group, 
                                    java.util.Arrays.asList(trackIndex));
                                parametersBuilder.addOverride(override);
                                trackFound = true;
                                break;
                            }
                        }
                        if (trackFound) break;
                    }
                    
                    if (!trackFound) {
                        DebugLog.w(TAG, "Text track not found for type=" + type + ", value=" + value + 
                            ". Keeping current selection.");
                    }
                }
            }
        }
        
        try {
            trackSelector.setParameters(parametersBuilder.build());
            
            // Give PlayerView time to update its controls
            mainHandler.postDelayed(() -> {
                if (exoPlayerView != null) {
                    updateSubtitleButtonVisibility();
                }
            }, 100);
        } catch (Exception e) {
            DebugLog.e(TAG, "Error setting text track parameters: " + e.getMessage());
        }
    }

    public void setSelectedTrack(int trackType, String type, String value) {
        if (player == null || trackSelector == null) return;
        
        if (controls) {
            return;
        }
        
        int rendererIndex = getTrackRendererIndex(trackType);
        if (rendererIndex == C.INDEX_UNSET) {
            return;
        }
        
        MappingTrackSelector.MappedTrackInfo info = trackSelector.getCurrentMappedTrackInfo();
        if (info == null) {
            return;
        }

        TrackGroupArray groups = info.getTrackGroups(rendererIndex);
        int groupIndex = C.INDEX_UNSET;
        List<Integer> tracks = new ArrayList<>();
        tracks.add(0);

        if (TextUtils.isEmpty(type)) {
            type = "default";
        }

        if ("disabled".equals(type)) {
            disableTrack(rendererIndex);
            return;
        } else if ("language".equals(type)) {
            for (int i = 0; i < groups.length; ++i) {
                Format format = groups.get(i).getFormat(0);
                if (format.language != null && format.language.equals(value)) {
                    groupIndex = i;
                    break;
                }
            }
        } else if ("title".equals(type)) {
            for (int i = 0; i < groups.length; ++i) {
                Format format = groups.get(i).getFormat(0);
                if (format.label != null && format.label.equals(value)) {
                    groupIndex = i;
                    break;
                }
            }
        } else if ("index".equals(type)) {
            int iValue = ReactBridgeUtils.safeParseInt(value, -1);
            if (iValue != -1) {
                if (trackType == C.TRACK_TYPE_VIDEO && groups.length == 1) {
                    groupIndex = 0;
                    if (iValue < groups.get(groupIndex).length) {
                        tracks.set(0, iValue);
                    }
                } else if (iValue < groups.length) {
                    groupIndex = iValue;
                }
            }
        } else if ("resolution".equals(type)) {
            int height = ReactBridgeUtils.safeParseInt(value, -1);
            if (height != -1) {
                for (int i = 0; i < groups.length; ++i) { // Search for the exact height
                    TrackGroup group = groups.get(i);
                    Format closestFormat = null;
                    int closestTrackIndex = -1;
                    boolean usingExactMatch = false;
                    for (int j = 0; j < group.length; j++) {
                        Format format = group.getFormat(j);
                        if (format.height == height) {
                            groupIndex = i;
                            tracks.set(0, j);
                            closestFormat = null;
                            closestTrackIndex = -1;
                            usingExactMatch = true;
                            break;
                        } else if (isUsingContentResolution) {
                            // When using content resolution rather than ads, we need to try and find the closest match if there is no exact match
                            if (closestFormat != null) {
                                if ((format.bitrate > closestFormat.bitrate || format.height > closestFormat.height) && format.height < height) {
                                    // Higher quality match
                                    closestFormat = format;
                                    closestTrackIndex = j;
                                }
                            } else if (format.height < height) {
                                closestFormat = format;
                                closestTrackIndex = j;
                            }
                        }
                    }
                    // This is a fallback if the new period contains only higher resolutions than the user has selected
                    if (closestFormat == null && isUsingContentResolution && !usingExactMatch) {
                        // No close match found - so we pick the lowest quality
                        int minHeight = Integer.MAX_VALUE;
                        for (int j = 0; j < group.length; j++) {
                            Format format = group.getFormat(j);
                            if (format.height < minHeight) {
                                minHeight = format.height;
                                groupIndex = i;
                                tracks.set(0, j);
                            }
                        }
                    }
                    // Selecting the closest match found
                    if (closestFormat != null && closestTrackIndex != -1) {
                        // We found the closest match instead of an exact one
                        groupIndex = i;
                        tracks.set(0, closestTrackIndex);
                    }
                }
            }
        } else if (trackType == C.TRACK_TYPE_TEXT && Util.SDK_INT > 18) { // Text default
            // Use system settings if possible
            CaptioningManager captioningManager
                    = (CaptioningManager)themedReactContext.getSystemService(Context.CAPTIONING_SERVICE);
            if (captioningManager != null && captioningManager.isEnabled()) {
                groupIndex = getGroupIndexForDefaultLocale(groups);
            }
        } else if (trackType == C.TRACK_TYPE_AUDIO) { // Audio default
            groupIndex = getGroupIndexForDefaultLocale(groups);
        }

        if (groupIndex == C.INDEX_UNSET && trackType == C.TRACK_TYPE_VIDEO && groups.length != 0) { // Video auto
            // Add all tracks as valid options for ABR to choose from
            TrackGroup group = groups.get(0);
            ArrayList<Integer> allTracks = new ArrayList<>(group.length);
            groupIndex = 0;
            for (int j = 0; j < group.length; j++) {
                allTracks.add(j);
            }

            // Valiate list of all tracks and add only supported formats
            int supportedFormatLength = 0;
            for (int g = 0; g < allTracks.size(); g++) {
                Format format = group.getFormat(g);
                if (isFormatSupported(format)) {
                    supportedFormatLength++;
                }
            }
            if (allTracks.size() == 1) {
                // With only one tracks we can't remove any tracks so attempt to play it anyway
                tracks = allTracks;
            } else {
                tracks =  new ArrayList<>(supportedFormatLength + 1);
                for (int k = 0; k < allTracks.size(); k++) {
                    Format format = group.getFormat(k);
                    if (isFormatSupported(format)) {
                        tracks.add(allTracks.get(k));
                    }
                }
            }
        }

        if (groupIndex == C.INDEX_UNSET) {
            disableTrack(rendererIndex);
            return;
        }

        try {
            TrackSelectionOverride selectionOverride = new TrackSelectionOverride(groups.get(groupIndex), tracks);

            DefaultTrackSelector.Parameters.Builder selectionParameters = trackSelector.getParameters()
                    .buildUpon()
                    .setExceedAudioConstraintsIfNecessary(true)
                    .setExceedRendererCapabilitiesIfNecessary(true)
                    .setExceedVideoConstraintsIfNecessary(true)
                    .setRendererDisabled(rendererIndex, false);

            // Clear existing overrides for this track type to avoid conflicts  
            // But be careful with audio tracks - don't clear unless explicitly selecting a different track
            if (trackType != C.TRACK_TYPE_AUDIO || !type.equals("default")) {
                selectionParameters.clearOverridesOfType(selectionOverride.getType());
            }

            if (trackType == C.TRACK_TYPE_VIDEO && isUsingVideoABR()) {
                selectionParameters.setMaxVideoBitrate(maxBitRate == 0 ? Integer.MAX_VALUE : maxBitRate);
            } else {
                selectionParameters.addOverride(selectionOverride);
            }

            // For audio tracks, ensure audio renderer stays enabled
            if (trackType == C.TRACK_TYPE_AUDIO) {
                selectionParameters.setForceHighestSupportedBitrate(false);
                selectionParameters.setForceLowestBitrate(false);
                DebugLog.d(TAG, "Audio track selection: group=" + groupIndex + ", tracks=" + tracks + 
                    ", override=" + selectionOverride);
            }

            trackSelector.setParameters(selectionParameters.build());
            DebugLog.d(TAG, "Applied track selection for type: " + trackType + ", group: " + groupIndex);
        } catch (Exception e) {
            DebugLog.e(TAG, "Error applying track selection: " + e.getMessage());
            e.printStackTrace();
        }
    }

    private boolean isFormatSupported(Format format) {
        int width = format.width == Format.NO_VALUE ? 0 : format.width;
        int height = format.height == Format.NO_VALUE ? 0 : format.height;
        float frameRate = format.frameRate == Format.NO_VALUE ? 0 : format.frameRate;
        String mimeType = format.sampleMimeType;
        if (mimeType == null) {
            return true;
        }
        boolean isSupported;
        try {
            MediaCodecInfo codecInfo = MediaCodecUtil.getDecoderInfo(mimeType, false, false);
            isSupported = codecInfo.isVideoSizeAndRateSupportedV21(width, height, frameRate);
        } catch (Exception e) {
            // Failed to get decoder info - assume it is supported
            isSupported = true;
        }
        return isSupported;
    }

    private int getGroupIndexForDefaultLocale(TrackGroupArray groups) {
        if (groups.length == 0){
            return C.INDEX_UNSET;
        }

        int groupIndex = 0; // default if no match
        String locale2 = Locale.getDefault().getLanguage(); // 2 letter code
        String locale3 = Locale.getDefault().getISO3Language(); // 3 letter code
        for (int i = 0; i < groups.length; ++i) {
            Format format = groups.get(i).getFormat(0);
            String language = format.language;
            if (language != null && (language.equals(locale2) || language.equals(locale3))) {
                groupIndex = i;
                break;
            }
        }
        return groupIndex;
    }

    public void setSelectedVideoTrack(String type, String value) {
        videoTrackType = type;
        videoTrackValue = value;
        if (!loadVideoStarted) setSelectedTrack(C.TRACK_TYPE_VIDEO, videoTrackType, videoTrackValue);
    }

    public void setSelectedAudioTrack(String type, String value) {
        audioTrackType = type;
        audioTrackValue = value;
        
        if (!controls && player != null && trackSelector != null) {
            setSelectedTrack(C.TRACK_TYPE_AUDIO, audioTrackType, audioTrackValue);
        }
    }

    public void setSelectedTextTrack(String type, String value) {
        textTrackType = type;
        textTrackValue = value;
        
        selectTextTrackInternal(type, value);
    }

    public void setPausedModifier(boolean paused) {
        isPaused = paused;
        if (player != null) {
            if (!paused) {
                resumePlayback();
            } else {
                pausePlayback();
            }
        }
    }

    public void setEnterPictureInPictureOnLeave(boolean enterPictureInPictureOnLeave) {
        this.enterPictureInPictureOnLeave = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && enterPictureInPictureOnLeave;
        if (player != null) {
            PictureInPictureUtil.applyAutoEnterEnabled(themedReactContext, pictureInPictureParamsBuilder, this.enterPictureInPictureOnLeave);
        }
    }

    protected void setIsInPictureInPicture(boolean isInPictureInPicture) {
        eventEmitter.onPictureInPictureStatusChanged.invoke(isInPictureInPicture);

        if (fullScreenPlayerView != null && fullScreenPlayerView.isShowing()) {
            if (isInPictureInPicture) fullScreenPlayerView.hideWithoutPlayer();
            return;
        }

        if (!isInPictureInPicture) {
            pictureInPictureOwner = new WeakReference<>(null);
            restoreRootViewChildren(true);
            return;
        }

        ReactExoplayerView owner = pictureInPictureOwner.get();
        if (owner == null || (owner != this && pictureInPictureOwnerIsFallback && enterPictureInPictureOnLeave)) {
            if (owner != null) owner.restoreRootViewChildren(true);
            pictureInPictureOwner = new WeakReference<>(this);
            pictureInPictureOwnerIsFallback = !enterPictureInPictureOnLeave;
            owner = this;
        }
        if (owner != this) return;

        ViewGroup rootView = getActivityRootView();
        if (rootView == null || exoPlayerView.getParent() == rootView) return;
        ViewGroup parent = (ViewGroup) exoPlayerView.getParent();
        if (parent != null) {
            parent.removeView(exoPlayerView);
        }
        rootViewChildrenOriginalVisibility.clear();
        for (int i = 0; i < rootView.getChildCount(); i++) {
            View child = rootView.getChildAt(i);
            rootViewChildrenOriginalVisibility.put(child, child.getVisibility());
            child.setVisibility(View.GONE);
        }
        rootView.addView(exoPlayerView, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }

    @Nullable
    private ViewGroup getActivityRootView() {
        Activity currentActivity = themedReactContext.getCurrentActivity();
        if (currentActivity == null) return null;
        return currentActivity.getWindow().getDecorView().findViewById(android.R.id.content);
    }

    /** Takes exoPlayerView out of the activity root and shows the views that were hidden for PiP. */
    private void restoreRootViewChildren(boolean reattach) {
        ViewParent parent = exoPlayerView.getParent();
        if (!rootViewChildrenOriginalVisibility.isEmpty() && parent instanceof ViewGroup && parent != this) {
            ((ViewGroup) parent).removeView(exoPlayerView);
        }
        for (Map.Entry<View, Integer> entry : rootViewChildrenOriginalVisibility.entrySet()) {
            entry.getKey().setVisibility(entry.getValue());
        }
        rootViewChildrenOriginalVisibility.clear();
        if (reattach && exoPlayerView.getParent() == null) {
            addView(exoPlayerView, 0, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
            reLayoutControls();
        }
    }

    public void enterPictureInPictureMode() {
        boolean claimed = pictureInPictureOwner.get() == null;
        if (claimed) {
            pictureInPictureOwner = new WeakReference<>(this);
            pictureInPictureOwnerIsFallback = false;
        }
        PictureInPictureParams _pipParams = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ArrayList<RemoteAction> actions = PictureInPictureUtil.getPictureInPictureActions(themedReactContext, isPaused, pictureInPictureReceiver);
            pictureInPictureParamsBuilder.setActions(actions);
            if (player != null && player.getPlaybackState() == Player.STATE_READY
                    && player.getVideoSize().width > 0 && player.getVideoSize().height > 0) {
                pictureInPictureParamsBuilder.setAspectRatio(PictureInPictureUtil.calcPictureInPictureAspectRatio(player));
            }
            _pipParams = pictureInPictureParamsBuilder.build();
        }
        boolean entered = PictureInPictureUtil.enterPictureInPictureMode(themedReactContext, _pipParams);
        if (!entered && claimed && pictureInPictureOwner.get() == this) {
            pictureInPictureOwner = new WeakReference<>(null);
        }
    }

    public void exitPictureInPictureMode() {
        Activity currentActivity = themedReactContext.getCurrentActivity();
        if (currentActivity == null) return;

        restoreRootViewChildren(true);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && currentActivity.isInPictureInPictureMode()) {
            currentActivity.moveTaskToBack(false);
        }
    }

    public void setMutedModifier(boolean muted) {
        this.muted = muted;
        if (player != null) {
            player.setVolume(muted ? 0.f : audioVolume);
        }
    }

    private void changeAudioOutput(AudioOutput output) {
        if (player != null) {
            int streamType = output.getStreamType();
            int usage = Util.getAudioUsageForStreamType(streamType);
            int contentType = Util.getAudioContentTypeForStreamType(streamType);
            AudioAttributes audioAttributes = new AudioAttributes.Builder().setUsage(usage)
                    .setContentType(contentType)
                    .build();
            player.setAudioAttributes(audioAttributes, false);
            AudioManager audioManager = (AudioManager) themedReactContext.getSystemService(Context.AUDIO_SERVICE);
            boolean isSpeakerOutput = output == AudioOutput.SPEAKER;
            audioManager.setMode(
                    isSpeakerOutput ? AudioManager.MODE_NORMAL
                            : AudioManager.MODE_IN_COMMUNICATION);
            audioManager.setSpeakerphoneOn(isSpeakerOutput);
        }
    }

    public void setAudioOutput(AudioOutput output) {
        if (audioOutput != output) {
            this.audioOutput = output;
            changeAudioOutput(output);
        }
    }

    public void setVolumeModifier(float volume) {
        audioVolume = volume;
        if (player != null) {
            player.setVolume(audioVolume);
        }
    }

    public void seekTo(long positionMs) {
        if (player != null) {
            player.seekTo(positionMs);
        }
    }

    public void setRateModifier(float newRate) {
        if (newRate <= 0) {
            DebugLog.w(TAG, "cannot set rate <= 0");
            return;
        }

        rate = newRate;

        if (player != null) {
            PlaybackParameters params = new PlaybackParameters(rate, 1f);
            player.setPlaybackParameters(params);
        }
    }

    public void setMaxBitRateModifier(int newMaxBitRate) {
        maxBitRate = newMaxBitRate;
        if (player != null && isUsingVideoABR()) {
            // do not apply yet if not auto
            trackSelector.setParameters(trackSelector.buildUponParameters()
                    .setMaxVideoBitrate(maxBitRate == 0 ? Integer.MAX_VALUE : maxBitRate));
        }
    }

    public void setPlayInBackground(boolean playInBackground) {
        this.playInBackground = playInBackground;
    }

    public void setDisableFocus(boolean disableFocus) {
        this.disableFocus = disableFocus;
    }

    public void setFocusable(boolean focusable) {
        this.focusable = focusable;
        exoPlayerView.setFocusable(this.focusable);
    }

    public void setShowNotificationControls(boolean showNotificationControls) {
        this.showNotificationControls = showNotificationControls;

        if (playbackServiceConnection == null && showNotificationControls) {
            setupPlaybackService();
        } else if(!showNotificationControls && playbackServiceConnection != null) {
            cleanupPlaybackService();
        }
    }

    public void setBufferingStrategy(BufferingStrategy.BufferingStrategyEnum _bufferingStrategy) {
        bufferingStrategy = _bufferingStrategy;
    }

    public boolean getPreventsDisplaySleepDuringVideoPlayback() {
        return preventsDisplaySleepDuringVideoPlayback;
    }

    public void setDisableDisconnectError(boolean disableDisconnectError) {
        this.disableDisconnectError = disableDisconnectError;
    }

    public void setFullscreen(boolean fullscreen) {
        if (fullscreen == isFullscreen) {
            return; // Avoid generating events when nothing is changing
        }
        isFullscreen = fullscreen;

        Activity activity = themedReactContext.getCurrentActivity();
        if (activity == null) {
            return;
        }

        if (isFullscreen) {
            fullScreenPlayerView = new FullScreenPlayerView(getContext(), exoPlayerView, this, null, new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    setFullscreen(false);
                }
            }, controlsConfig);
            refreshControlsStyles();
            eventEmitter.onVideoFullscreenPlayerWillPresent.invoke();
            if (fullScreenPlayerView != null) {
                fullScreenPlayerView.show();
            }
            UiThreadUtil.runOnUiThread(() -> {
                eventEmitter.onVideoFullscreenPlayerDidPresent.invoke();
            });
        } else {
            eventEmitter.onVideoFullscreenPlayerWillDismiss.invoke();
            if (fullScreenPlayerView != null) {
                fullScreenPlayerView.dismiss();
                reLayoutControls();
                refreshControlsStyles();
                if (!controls && exoPlayerView != null) {
                    exoPlayerView.hideController();
                }
            }
            UiThreadUtil.runOnUiThread(() -> {
                eventEmitter.onVideoFullscreenPlayerDidDismiss.invoke();
            });
        }
    }

    @Override
    public void onDrmKeysLoaded(int windowIndex, MediaSource.MediaPeriodId mediaPeriodId) {
        DebugLog.d("DRM Info", "onDrmKeysLoaded");
    }

    @Override
    public void onDrmSessionAcquired(int windowIndex, MediaSource.MediaPeriodId mediaPeriodId, int state) {
        DebugLog.d("DRM Info", "onDrmSessionAcquired");
    }

    @Override
    public void onDrmSessionReleased(int windowIndex, MediaSource.MediaPeriodId mediaPeriodId) {
        DebugLog.d("DRM Info", "onDrmSessionReleased");
    }

    @Override
    public void onDrmSessionManagerError(int windowIndex, MediaSource.MediaPeriodId mediaPeriodId, @NonNull Exception e) {
        DebugLog.d("DRM Info", "onDrmSessionManagerError");
        eventEmitter.onVideoError.invoke("onDrmSessionManagerError", e, "3002");
    }

    @Override
    public void onDrmKeysRestored(int windowIndex, MediaSource.MediaPeriodId mediaPeriodId) {
        DebugLog.d("DRM Info", "onDrmKeysRestored");
    }

    @Override
    public void onDrmKeysRemoved(int windowIndex, MediaSource.MediaPeriodId mediaPeriodId) {
        DebugLog.d("DRM Info", "onDrmKeysRemoved");
    }

    /**
     * Handling controls prop
     *
     * @param controls  Controls prop, if true enable controls, if false disable them
     *                  Note: Controls are always visible in fullscreen mode, even if controls={false}
     */
    public void setControls(boolean controls) {
        this.controls = controls;
        boolean shouldShowControls = controls || isFullscreen;
        if (shouldShowControls) {
            updateControllerConfig();
        }
        refreshControlsStyles();
    }

    public void setSubtitleStyle(SubtitleStyle style) {
        exoPlayerView.setSubtitleStyle(style);
    }

    public void setShutterColor(Integer color) {
        exoPlayerView.setShutterColor(color);
    }

    @Override
    public void onAdEvent(AdEvent adEvent) {
        if (adEvent.getAdData() != null) {
            eventEmitter.onReceiveAdEvent.invoke(adEvent.getType().name(), adEvent.getAdData());
        } else {
            eventEmitter.onReceiveAdEvent.invoke(adEvent.getType().name(), null);
        }
    }

    @Override
    public void onAdError(AdErrorEvent adErrorEvent) {
        AdError error = adErrorEvent.getError();
        Map<String, String> errMap = Map.of(
                "message", error.getMessage(),
                "code", String.valueOf(error.getErrorCode()),
                "type", String.valueOf(error.getErrorType())
        );
        eventEmitter.onReceiveAdEvent.invoke("ERROR", errMap);
        
        handleDaiBackupStream();
    }

    public void setControlsStyles(ControlsConfig controlsStyles) {
        controlsConfig = controlsStyles;
        if (exoPlayerView != null) {
            exoPlayerView.setHideLiveBadge(controlsConfig.getHideLiveBadge());
        }
        refreshControlsStyles();
    }
    
    /**
     * Checks if the source is a DAI (Dynamic Ad Insertion) request.
     *
     * A DAI request is identified by either:
     * - VOD: both contentSourceId and videoId are present
     * - Live: assetKey is present
     *
     * @param source The source to check
     * @return true if the source is a DAI request, false otherwise
     */
    private boolean isDaiRequest(Source source) {
        if (source == null || source.getAdsProps() == null) {
            return false;
        }
        return source.getAdsProps().isDAI();
    }

    /**
     * Creates and configures a server-side ad insertion (SSAI) AdsLoader for DAI.
     *
     * @return The configured IMA server-side ad insertion AdsLoader
     */
    private ImaServerSideAdInsertionMediaSource.AdsLoader createAdsLoader() {
        ImaServerSideAdInsertionMediaSource.AdsLoader.Builder adsLoaderBuilder =
                new ImaServerSideAdInsertionMediaSource.AdsLoader.Builder(getContext(), exoPlayerView.getPlayerView())
                        .setAdEventListener(this)
                        .setAdErrorListener(this);

        return adsLoaderBuilder.build();
    }

    /**
     * Creates and configures a media source factory for DAI playback.
     *
     * @return The configured DefaultMediaSourceFactory with DAI support
     */
    private DefaultMediaSourceFactory createDaiMediaSourceFactory() {
        daiAdsLoader = createAdsLoader();

        DataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(getContext());
        DefaultMediaSourceFactory mediaSourceFactory = new DefaultMediaSourceFactory(dataSourceFactory);

        ImaServerSideAdInsertionMediaSource.Factory adsMediaSourceFactory =
                new ImaServerSideAdInsertionMediaSource.Factory(daiAdsLoader, mediaSourceFactory);

        mediaSourceFactory.setServerSideAdInsertionMediaSourceFactory(adsMediaSourceFactory);
        
        return mediaSourceFactory;
    }

    /**
     * Initializes the player for DAI source.
     *
     * Requests the DAI stream and completes player initialization.
     *
     * @param runningSource The source containing DAI properties
     */
    private void initializeDaiSource(Source runningSource) {
        if (player == null) {
            DebugLog.w(TAG, "Player is null in initializeDaiSource, skipping DAI initialization");
            return;
        }

        requestDaiStream(runningSource);

        player.prepare();
        playerNeedsSource = false;

        eventEmitter.onVideoLoadStart.invoke();
        loadVideoStarted = true;

        finishPlayerInitialization();
    }

    /**
     * Requests a DAI stream from Google IMA using the ExoPlayer IMA extension.
     *
     * Builds an SSAI URI based on the provided parameters and sets it on the player.
     * Supports both VOD (contentSourceId + videoId) and Live (assetKey) streams.
     *
     * @param runningSource The source containing DAI properties
     */
    private void requestDaiStream(Source runningSource) {
        if (daiAdsLoader == null) {
            eventEmitter.onVideoError.invoke("DaiAdsLoader is null", null, "DAI_ADS_LOADER_NULL_ERROR");
            return;
        }
        
        daiAdsLoader.setPlayer(player);
        
        AdsProps adsProps = runningSource.getAdsProps();
        int streamFormat = "dash".equalsIgnoreCase(adsProps.getFormat()) ? CONTENT_TYPE_DASH : CONTENT_TYPE_HLS;
        
        try {
            Uri.Builder uriBuilder;
            
            if (adsProps.isDAILive()) {
                uriBuilder = new ImaServerSideAdInsertionUriBuilder()
                        .setAssetKey(adsProps.getAssetKey())
                        .setFormat(streamFormat)
                        .build()
                        .buildUpon();
            } else if (adsProps.isDAIVod()) {
                uriBuilder = new ImaServerSideAdInsertionUriBuilder()
                        .setContentSourceId(adsProps.getContentSourceId())
                        .setVideoId(adsProps.getVideoId())
                        .setFormat(streamFormat)
                        .build()
                        .buildUpon();
            } else {
                throw new IllegalArgumentException("Either assetKey (for live) or contentSourceId+videoId (for VOD) must be provided");
            }
            
            Map<String, String> adTagParameters = adsProps.getAdTagParameters();
            if (adTagParameters != null && !adTagParameters.isEmpty()) {
                for (Map.Entry<String, String> entry : adTagParameters.entrySet()) {
                    uriBuilder.appendQueryParameter(entry.getKey(), entry.getValue());
                }
            }
            
            Uri ssaiUri = uriBuilder.build();
            MediaItem ssaiMediaItem = MediaItem.fromUri(ssaiUri);
            
            player.setMediaItem(ssaiMediaItem);
        } catch (Exception e) {
            eventEmitter.onVideoError.invoke("DAI stream request failed: " + e.getMessage(), e, "DAI_REQUEST_ERROR");
            handleDaiBackupStream();
        }
    }

    /**
     * Handles fallback to backup stream when DAI stream fails.
     *
     * If a backup stream URI is available in the DAI properties, it cleans up DAI resources
     * and switches to the backup stream.
     *
     * @return true if backup stream was successfully used, false otherwise
     */
    private boolean handleDaiBackupStream() {
        if (source == null || source.getAdsProps() == null) {
            return false;
        }
        
        String fallbackStreamUri = source.getAdsProps().getFallbackUri();
        if (fallbackStreamUri == null || fallbackStreamUri.isEmpty()) {
            return false;
        }
        
        DebugLog.d(TAG, "DAI stream error occurred, falling back to backup stream URI: " + fallbackStreamUri);
        
        WritableMap backupSourceMap = Arguments.createMap();
        backupSourceMap.putString("uri", fallbackStreamUri);
        backupSourceMap.putBoolean("isNetwork", true);
        
        Source backupSource = Source.parse(backupSourceMap, themedReactContext);
        if (backupSource == null || backupSource.getUri() == null) {
            return false;
        }
        
        if (daiAdsLoader != null) {
            daiAdsLoader.setPlayer(null);
        }
        
        setSrc(backupSource);
        
        return true;
    }
}
