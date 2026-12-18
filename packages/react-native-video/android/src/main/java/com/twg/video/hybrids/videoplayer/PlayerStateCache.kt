package com.margelo.nitro.video

import android.os.SystemClock
import androidx.annotation.MainThread
import androidx.media3.common.C
import androidx.media3.common.Player

/**
 * The player state that getters called from JS read, so they never wait for the main thread
 * (#4820). ExoPlayer is only used on the main thread, its application thread: the main thread
 * copies its state here after every change ([publish]) and the JS thread reads the copy under
 * [lock].
 *
 * A write from JS sets the value it asks for at once and keeps it until the main thread has
 * applied the write ([applied]). A getter right after a setter returns the new value, and an older
 * value published in between does not overwrite it.
 *
 * While the player plays, the position moves on with the clock from the last copy. ExoPlayer itself
 * follows its playback clock (the audio track), so right after a start the estimate can be ahead by
 * the audio latency until the next copy (an event or a progress tick).
 *
 * Position and duration are the content's (`contentPosition`, `contentDuration`): they equal
 * the player's own while no ad plays, and during an ad they keep describing the content (where
 * it resumes), which does not move on while the ad is on screen.
 */
internal class PlayerStateCache : Player.Listener {
  enum class Field { POSITION, PLAYING, SPEED, VOLUME, REPEAT }

  private val lock = Any()

  // Writes from JS not yet applied on the main thread, per field.
  private val pending = IntArray(Field.values().size)

  private var positionMs = 0L
  // SystemClock.elapsedRealtime() at which positionMs was taken.
  private var positionAtMs = 0L
  private var durationMs = C.TIME_UNSET
  private var playing = false
  // An ad is on screen: the content position stays where the content resumes.
  private var playingAd = false
  // STATE_READY and nothing suppresses playback: play() starts playing at once.
  private var canPlayNow = false
  private var speed = 1f
  private var volume = 1f
  private var repeatOne = false

  // For a player without a listener of its own. ExoPlayer holds its listeners, so this class must
  // not lead to the object that owns it (see DroppedPlayerCleaner).
  override fun onEvents(player: Player, events: Player.Events) = publish(player)

  /** Copies the player's state, except values that a JS write still on its way has set. */
  @MainThread
  fun publish(player: Player) {
    val now = SystemClock.elapsedRealtime()
    val position = player.contentPosition
    val duration = player.contentDuration
    val isPlaying = player.isPlaying
    val isPlayingAd = player.isPlayingAd
    val ready = player.playbackState == Player.STATE_READY &&
      player.playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_NONE
    val playerSpeed = player.playbackParameters.speed
    val playerVolume = player.volume
    val repeat = player.repeatMode == Player.REPEAT_MODE_ONE
    synchronized(lock) {
      if (pending[Field.POSITION.ordinal] == 0) {
        positionMs = position
        positionAtMs = now
      } else {
        rebase(now)
      }
      durationMs = duration
      playingAd = isPlayingAd
      canPlayNow = ready
      if (pending[Field.PLAYING.ordinal] == 0) playing = isPlaying
      if (pending[Field.SPEED.ordinal] == 0) speed = playerSpeed
      if (pending[Field.VOLUME.ordinal] == 0) volume = playerVolume
      if (pending[Field.REPEAT.ordinal] == 0) repeatOne = repeat
    }
  }

  /** The main thread has applied (or dropped) one write to [field]: copy the player again. */
  @MainThread
  fun applied(field: Field, player: Player) {
    synchronized(lock) {
      if (pending[field.ordinal] > 0) pending[field.ordinal]--
    }
    publish(player)
  }

  /** [ms] null: no position to go to yet (the end of a source whose duration is not known). */
  fun requestPosition(ms: Long?) = synchronized(lock) {
    pending[Field.POSITION.ordinal]++
    if (ms != null) {
      positionMs = ms.coerceAtLeast(0L)
      positionAtMs = SystemClock.elapsedRealtime()
    }
  }

  fun requestPlaying(play: Boolean) = synchronized(lock) {
    rebase(SystemClock.elapsedRealtime())
    pending[Field.PLAYING.ordinal]++
    playing = play && canPlayNow
  }

  fun requestSpeed(value: Float) = synchronized(lock) {
    rebase(SystemClock.elapsedRealtime())
    pending[Field.SPEED.ordinal]++
    speed = value
  }

  /** [value] null: a write that leaves the volume as it is (an unmute while not muted). */
  fun requestVolume(value: Float?) = synchronized(lock) {
    pending[Field.VOLUME.ordinal]++
    // ExoPlayer keeps the volume in this range.
    if (value != null) volume = value.coerceIn(0f, 1f)
  }

  fun requestRepeat(one: Boolean) = synchronized(lock) {
    pending[Field.REPEAT.ordinal]++
    repeatOne = one
  }

  val currentTimeSeconds: Double
    get() = synchronized(lock) { estimatedPositionMs(SystemClock.elapsedRealtime()) / 1000.0 }

  /** NaN while the duration is not known, like the player's `C.TIME_UNSET`. */
  val durationSeconds: Double
    get() = synchronized(lock) {
      if (durationMs == C.TIME_UNSET) Double.NaN else durationMs.toDouble() / 1000.0
    }

  val isPlaying: Boolean
    get() = synchronized(lock) { playing }

  val playbackSpeed: Float
    get() = synchronized(lock) { speed }

  val playerVolume: Float
    get() = synchronized(lock) { volume }

  val isRepeatOne: Boolean
    get() = synchronized(lock) { repeatOne }

  // Caller holds the lock.
  private fun estimatedPositionMs(now: Long): Long {
    var position = positionMs
    if (playing && !playingAd) position += ((now - positionAtMs) * speed).toLong()
    if (durationMs != C.TIME_UNSET) position = position.coerceAtMost(durationMs)
    return position.coerceAtLeast(0L)
  }

  // Caller holds the lock: moves the copied position to [now] before playing or speed changes.
  private fun rebase(now: Long) {
    positionMs = estimatedPositionMs(now)
    positionAtMs = now
  }
}
