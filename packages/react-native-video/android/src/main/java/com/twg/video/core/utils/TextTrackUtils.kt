package com.twg.video.core.utils

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import com.margelo.nitro.video.HybridVideoPlayerSourceSpec
import com.margelo.nitro.video.TextTrack

@UnstableApi
object TextTrackUtils {
    /**
     * The start of the id `MediaItemUtils` gives each external subtitle (`external-subtitle-<uri>`).
     * Media3 copies a subtitle configuration's id into its track's `Format.id`.
     */
    const val EXTERNAL_SUBTITLE_ID_PREFIX = "external-subtitle-"

    /**
     * Whether a text track is one of the source's external subtitles. Told by the id it was
     * given, not by its label: a label such as "English" is also part of a stream's own
     * "English (SDH)", and an empty label is part of every label.
     */
    private fun isExternal(format: Format): Boolean =
        format.id?.contains(EXTERNAL_SUBTITLE_ID_PREFIX) == true

    fun getAvailableTextTracks(player: ExoPlayer, source: HybridVideoPlayerSourceSpec): Array<TextTrack> {
        return Threading.runOnMainThreadSync {
            val tracks = mutableListOf<TextTrack>()
            val currentTracks = player.currentTracks
            var globalTrackIndex = 0

            // Get all text tracks from the current player tracks (includes both built-in and external)
            for (trackGroup in currentTracks.groups) {
                if (trackGroup.type == C.TRACK_TYPE_TEXT) {
                    for (trackIndex in 0 until trackGroup.length) {
                        val format = trackGroup.getTrackFormat(trackIndex)
                        val trackId = format.id ?: "text-$globalTrackIndex"
                        val label = format.label ?: "Unknown ${globalTrackIndex + 1}"
                        val language = format.language
                        val isSelected = trackGroup.isTrackSelected(trackIndex)

                        val finalTrackId =
                            if (isExternal(format)) "external-$globalTrackIndex" else trackId

                        tracks.add(
                            TextTrack(
                                id = finalTrackId,
                                label = label,
                                language = language,
                                selected = isSelected
                            )
                        )
                        
                        globalTrackIndex++
                    }
                }
            }

            tracks.toTypedArray()
        }
    }

    fun selectTextTrack(
        player: ExoPlayer,
        textTrack: TextTrack?,
        source: HybridVideoPlayerSourceSpec,
    ): Int? {
        return Threading.runOnMainThreadSync {
            val trackSelector = player.trackSelectionParameters.buildUpon()

            // If textTrack is null, disable all text tracks
            if (textTrack == null) {
                trackSelector.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                player.trackSelectionParameters = trackSelector.build()
                return@runOnMainThreadSync null
            }

            if (textTrack.id.isEmpty()) {
                // Disable all text tracks
                trackSelector.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                player.trackSelectionParameters = trackSelector.build()
                return@runOnMainThreadSync null
            }

            val currentTracks = player.currentTracks
            var trackFound = false
            var selectedExternalTrackIndex: Int? = null
            var globalTrackIndex = 0

            // Find and select the specific text track
            for (trackGroup in currentTracks.groups) {
                if (trackGroup.type == C.TRACK_TYPE_TEXT) {
                    for (trackIndex in 0 until trackGroup.length) {
                        val format = trackGroup.getTrackFormat(trackIndex)
                        val currentTrackId = format.id ?: "text-$globalTrackIndex"

                        val isExternal = isExternal(format)
                        val finalTrackId =
                            if (isExternal) "external-$globalTrackIndex" else currentTrackId

                        if (finalTrackId == textTrack.id) {
                            // Enable this specific track
                            trackSelector.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                            trackSelector.setOverrideForType(
                                TrackSelectionOverride(
                                    trackGroup.mediaTrackGroup,
                                    listOf(trackIndex)
                                )
                            )

                            // Update selection state
                            selectedExternalTrackIndex = if (isExternal) {
                                globalTrackIndex
                            } else {
                                null
                            }

                            trackFound = true
                            break
                        }
                        
                        globalTrackIndex++
                    }
                    if (trackFound) {
                        break
                    }
                }
            }

            // Apply the track selection parameters regardless of whether we found a track
            player.trackSelectionParameters = trackSelector.build()
            selectedExternalTrackIndex
        }
    }

    fun getSelectedTrack(player: ExoPlayer, source: HybridVideoPlayerSourceSpec): TextTrack? {
        return Threading.runOnMainThreadSync {
            val currentTracks = player.currentTracks
            var globalTrackIndex = 0

            // Find the currently selected text track
            for (trackGroup in currentTracks.groups) {
                if (trackGroup.type == C.TRACK_TYPE_TEXT && trackGroup.isSelected) {
                    for (trackIndex in 0 until trackGroup.length) {
                        if (trackGroup.isTrackSelected(trackIndex)) {
                            val format = trackGroup.getTrackFormat(trackIndex)
                            val trackId = format.id ?: "text-$globalTrackIndex"
                            val label = format.label ?: "Unknown ${globalTrackIndex + 1}"
                            val language = format.language

                            val finalTrackId =
                                if (isExternal(format)) "external-$globalTrackIndex" else trackId

                            return@runOnMainThreadSync TextTrack(
                                id = finalTrackId,
                                label = label,
                                language = language,
                                selected = true
                            )
                        }
                        globalTrackIndex++
                    }
                } else if (trackGroup.type == C.TRACK_TYPE_TEXT) {
                    // Still need to increment global index for non-selected text track groups
                    globalTrackIndex += trackGroup.length
                }
            }

            null
        }
    }
}
