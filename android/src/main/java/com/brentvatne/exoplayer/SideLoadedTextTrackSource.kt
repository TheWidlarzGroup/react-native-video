package com.brentvatne.exoplayer

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.ParserException
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy.LoadErrorInfo
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorInput
import androidx.media3.extractor.ExtractorsFactory
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.text.SubtitleExtractor
import androidx.media3.extractor.text.SubtitleParser
import com.brentvatne.common.toolbox.DebugLog

/**
 * The media source of one side-loaded text track.
 *
 * It is merged with the video, so an error here would stop the playback: the track is listed, but a file that
 * cannot be loaded or parsed has no cues, and the video plays without them. Errors are retried as usual first,
 * at most minLoadRetryCount times (a policy that retries a lost connection forever would otherwise hold the video
 * back while only the text track's server is unreachable); an HTTP 4xx answer is final.
 */
internal object SideLoadedTextTrackSource {
    private const val TAG = "SideLoadedTextTrack"

    @JvmStatic
    fun create(
        uri: Uri,
        format: Format,
        dataSourceFactory: DataSource.Factory,
        subtitleParserFactory: SubtitleParser.Factory,
        loadErrorHandlingPolicy: LoadErrorHandlingPolicy,
        minLoadRetryCount: Int
    ): MediaSource {
        val errors = ErrorPolicy(uri, loadErrorHandlingPolicy, minLoadRetryCount)
        val extractorsFactory = ExtractorsFactory {
            arrayOf(LenientExtractor(uri, SubtitleExtractor(subtitleParserFactory.create(format), format)))
        }
        return ProgressiveMediaSource.Factory({ OptionalDataSource(dataSourceFactory.createDataSource(), errors) }, extractorsFactory)
            .setLoadErrorHandlingPolicy(errors)
            .createMediaSource(MediaItem.fromUri(uri))
    }

    /** Retries as [policy] does. Where it would fail, gives up instead: the next attempt reads an empty file. */
    private class ErrorPolicy(val uri: Uri, val policy: LoadErrorHandlingPolicy, val maxRetryCount: Int) : LoadErrorHandlingPolicy by policy {
        @Volatile
        var gaveUp = false
            private set

        override fun getRetryDelayMsFor(loadErrorInfo: LoadErrorInfo): Long {
            val exception = loadErrorInfo.exception
            val delayMs = policy.getRetryDelayMsFor(loadErrorInfo)
            val isClientError = exception is InvalidResponseCodeException && exception.responseCode in 400..499
            val retryCount = minOf(policy.getMinimumLoadableRetryCount(loadErrorInfo.mediaLoadData.dataType), maxRetryCount)
            if (!isClientError && delayMs != C.TIME_UNSET && loadErrorInfo.errorCount <= retryCount) return delayMs
            DebugLog.w(TAG, "No cues from $uri: $exception")
            gaveUp = true
            return 0
        }

        override fun getMinimumLoadableRetryCount(dataType: Int): Int = Int.MAX_VALUE
    }

    private class OptionalDataSource(private val dataSource: DataSource, private val errors: ErrorPolicy) : DataSource by dataSource {
        private var isEmpty = false

        override fun open(dataSpec: DataSpec): Long {
            isEmpty = errors.gaveUp
            return if (isEmpty) 0 else dataSource.open(dataSpec)
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int = if (isEmpty) C.RESULT_END_OF_INPUT else dataSource.read(buffer, offset, length)

        // Default methods of a Java interface are not delegated
        override fun getResponseHeaders(): Map<String, List<String>> = dataSource.responseHeaders
    }

    private class LenientExtractor(private val uri: Uri, private val extractor: Extractor) : Extractor by extractor {
        override fun read(input: ExtractorInput, seekPosition: PositionHolder): Int =
            try {
                extractor.read(input, seekPosition)
            } catch (e: ParserException) {
                DebugLog.w(TAG, "No cues from $uri: $e")
                Extractor.RESULT_END_OF_INPUT
            }
    }
}
