package com.twg.video.core.player

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.cache.Cache
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.CacheEvictor
import androidx.media3.datasource.cache.CacheKeyFactory
import androidx.media3.datasource.cache.ContentMetadata
import androidx.media3.datasource.cache.ContentMetadataMutations
import androidx.media3.datasource.cache.CacheSpan
import androidx.media3.datasource.cache.SimpleCache
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.TreeSet

/**
 * The on-disk cache behind `shouldCache`.
 *
 * One cache for the whole process: Media3 allows a single [SimpleCache] per directory, and
 * creating a second one for the same folder throws. That is also why the size limit is not
 * changed by building a new cache: the evictor is created once and its limit can be changed
 * while players are reading the cache ([ResizableLruEvictor]).
 */
@OptIn(UnstableApi::class)
object VideoCache {
  private const val DIRECTORY = "RNVCache"

  /** Least recently used files are evicted above this size, unless the app sets another one. */
  const val DEFAULT_MAX_BYTES = 500L * 1024 * 1024

  private var cache: SimpleCache? = null
  private val evictor = ResizableLruEvictor(DEFAULT_MAX_BYTES)

  // Keys of the files that a data source has open right now; clear() and remove() leave them.
  private val useLock = Any()
  private val keysInUse = HashMap<String, Int>()

  @Synchronized
  private fun get(context: Context): SimpleCache {
    cache?.let { return it }

    val appContext = context.applicationContext
    return SimpleCache(
      File(appContext.cacheDir, DIRECTORY),
      evictor,
      StandaloneDatabaseProvider(appContext)
    ).also { cache = it }
  }

  internal fun retain(key: String) {
    synchronized(useLock) {
      keysInUse[key] = (keysInUse[key] ?: 0) + 1
    }
  }

  internal fun release(key: String) {
    synchronized(useLock) {
      val count = keysInUse[key] ?: return
      if (count > 1) {
        keysInUse[key] = count - 1
      } else {
        keysInUse.remove(key)
      }
    }
  }

  // Managing the cache from JS (`setVideoCacheSizeAsync` and the others). They wait for the
  // cache's lock and touch the disk: call them off the main and the JS thread.

  /**
   * Sets the size limit (not persisted). Does not wait for the disk, and must run before the
   * cache is opened: opening it hands every file on disk to the evictor, which evicts those
   * above the limit of that moment. Call [trim] to evict what is above the new limit.
   */
  fun setMaxBytes(bytes: Long) {
    evictor.maxBytes = bytes.coerceAtLeast(0)
  }

  /**
   * Evicts the least recently used files above the limit. SimpleCache calls its evictor under
   * its own lock, so this takes that lock too.
   */
  fun trim(context: Context) {
    val cache = get(context)
    synchronized(cache) {
      evictor.trim(cache)
    }
  }

  /** Bytes of the cached spans on disk. */
  fun size(context: Context): Long = get(context).cacheSpace

  /**
   * Removes every file that no data source has open. An open file stays; it is evicted as
   * usual once it is the least recently used.
   */
  fun clear(context: Context) {
    val cache = get(context)
    synchronized(useLock) {
      for (key in cache.keys) {
        if (!keysInUse.containsKey(key)) removeQuietly(cache, key)
      }
    }
  }

  /**
   * Removes the file of one source. Returns false when nothing was cached for it, or when a data
   * source has it open (the file then stays).
   */
  fun remove(context: Context, uri: String, headers: Map<String, String>?): Boolean {
    val cache = get(context)
    val key = key(uri, headers ?: emptyMap())
    synchronized(useLock) {
      if (keysInUse.containsKey(key) || cache.getCachedSpans(key).isEmpty()) return false
      return removeQuietly(cache, key)
    }
  }

  private fun removeQuietly(cache: Cache, key: String): Boolean = try {
    cache.removeResource(key)
    true
  } catch (_: Exception) {
    // The cache could not be initialised (for example the disk is full): nothing to remove.
    false
  }

  /**
   * Wraps [upstream] so that what it downloads is written to the cache and read from it next time.
   * A cache that cannot be read or written never fails playback: the request goes upstream.
   *
   * A file that is only partly on disk is checked against the server before it is used again,
   * so a file that was replaced under the same address is downloaded anew.
   *
   * @param headers the request headers of the source. They are part of the cache key.
   */
  fun wrap(
    context: Context,
    upstream: DataSource.Factory,
    headers: Map<String, String>? = null
  ): DataSource.Factory {
    val sourceHeaders = headers ?: emptyMap()
    val cache = get(context)
    val keyFactory = CacheKeyFactory { dataSpec -> key(dataSpec.uri.toString(), sourceHeaders) }

    return DataSource.Factory {
      // Shared by the two wrappers of one data source: the network side sees the redirected
      // uri, so it takes the key from the side that sees the uri of the source.
      val file = CachedFile()
      val cached = CacheDataSource.Factory()
        .setCache(cache)
        .setUpstreamDataSourceFactory { VersionRecordingDataSource(upstream.createDataSource(), cache, file) }
        .setCacheKeyFactory(keyFactory)
        .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
        .createDataSource()
      VersionCheckingDataSource(cached, cache, upstream, keyFactory, file)
    }
  }

  /**
   * The headers are part of the key: a file fetched with one Authorization header must not be
   * played for a source with another one. A refreshed token therefore starts a new file.
   * Same recipe as VideoCache.swift on iOS: SHA-256 of the uri and the sorted
   * `lowercased-name:value` header lines, joined with new lines.
   */
  internal fun key(uri: String, headers: Map<String, String>): String {
    val headerLines = headers.map { "${it.key.lowercase()}:${it.value}" }.sorted()
    val text = (listOf(uri) + headerLines).joinToString("\n")
    return MessageDigest.getInstance("SHA-256")
      .digest(text.toByteArray(Charsets.UTF_8))
      .joinToString("") { "%02x".format(it) }
  }
}

private const val METADATA_VERSION = "rnv_version"

/** The cache key of the file a data source is reading. */
private class CachedFile {
  var key: String? = null
}

/**
 * What tells two versions of a file apart: `Last-Modified`, or the `ETag` when there is none.
 * A weak ETag counts like a strong one.
 */
private fun versionOf(headers: Map<String, List<String>>): String? {
  fun header(name: String): String? =
    headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value?.firstOrNull()?.trim()

  header("Last-Modified")?.takeIf { it.isNotEmpty() }?.let { return "modified:$it" }
  return header("ETag")?.removePrefix("W/")?.takeIf { it.isNotEmpty() }?.let { "etag:$it" }
}

/** The length of the whole file from `Content-Range: bytes 0-0/1234`, or null when it is not given. */
private fun totalLengthOf(headers: Map<String, List<String>>): Long? {
  val contentRange = headers.entries
    .firstOrNull { it.key.equals("Content-Range", ignoreCase = true) }?.value?.firstOrNull() ?: return null
  return contentRange.substringAfterLast('/', "").trim().toLongOrNull()
}

/** Passes everything to [delegate]; subclasses change [open]. */
@OptIn(UnstableApi::class)
private open class ForwardingDataSource(protected val delegate: DataSource) : DataSource {
  override fun addTransferListener(transferListener: TransferListener) = delegate.addTransferListener(transferListener)
  override fun open(dataSpec: DataSpec): Long = delegate.open(dataSpec)
  override fun read(buffer: ByteArray, offset: Int, length: Int): Int = delegate.read(buffer, offset, length)
  override fun getUri(): Uri? = delegate.uri
  override fun getResponseHeaders(): Map<String, List<String>> = delegate.responseHeaders
  override fun close() = delegate.close()
}

/**
 * Sits between the cache and the network and remembers which version of the file the cached
 * bytes come from.
 */
@OptIn(UnstableApi::class)
private class VersionRecordingDataSource(
  delegate: DataSource,
  private val cache: Cache,
  private val file: CachedFile
) : ForwardingDataSource(delegate) {
  override fun open(dataSpec: DataSpec): Long {
    val length = delegate.open(dataSpec)
    val key = file.key ?: return length
    try {
      val version = versionOf(delegate.responseHeaders)
      if (version != null && cache.getContentMetadata(key).get(METADATA_VERSION, null as String?) == null) {
        cache.applyContentMetadataMutations(key, ContentMetadataMutations().set(METADATA_VERSION, version))
      }
    } catch (_: IOException) {
      // The version is only a safeguard, playback goes on without it.
    }
    return length
  }
}

/**
 * Sits above the cache. Before a file that is only partly on disk is used, it asks the server
 * for one byte and drops the cached part when the version or the length is different.
 * A complete file is played from disk without a request, and without a connection the cached
 * part is used as it is.
 */
@OptIn(UnstableApi::class)
private class VersionCheckingDataSource(
  delegate: DataSource,
  private val cache: Cache,
  private val upstream: DataSource.Factory,
  private val keyFactory: CacheKeyFactory,
  private val file: CachedFile
) : ForwardingDataSource(delegate) {
  private var checked = false
  private var keyInUse: String? = null

  override fun open(dataSpec: DataSpec): Long {
    val key = keyFactory.buildCacheKey(dataSpec)
    file.key = key
    if (keyInUse != key) {
      keyInUse?.let { VideoCache.release(it) }
      VideoCache.retain(key)
      keyInUse = key
    }
    if (!checked) {
      checked = true
      dropStaleFile(dataSpec, key)
    }
    return delegate.open(dataSpec)
  }

  // Media3 calls close() after every open(), also after one that threw.
  override fun close() {
    try {
      delegate.close()
    } finally {
      keyInUse?.let { VideoCache.release(it) }
      keyInUse = null
    }
  }

  private fun dropStaleFile(dataSpec: DataSpec, key: String) {
    try {
      val metadata = cache.getContentMetadata(key)
      val storedLength = ContentMetadata.getContentLength(metadata)
      val cachedBytes = cache.getCachedBytes(key, 0, C.LENGTH_UNSET.toLong())
      val isComplete = storedLength != C.LENGTH_UNSET.toLong() && cachedBytes >= storedLength
      if (cachedBytes <= 0 || isComplete) return

      val storedVersion = metadata.get(METADATA_VERSION, null as String?)
      val probe = upstream.createDataSource()
      val headers = try {
        probe.open(
          DataSpec.Builder()
            .setUri(dataSpec.uri)
            .setHttpRequestHeaders(dataSpec.httpRequestHeaders)
            .setPosition(0)
            .setLength(1)
            .build()
        )
        probe.responseHeaders
      } finally {
        probe.close()
      }

      val version = versionOf(headers)
      val totalLength = totalLengthOf(headers)
      val versionChanged = storedVersion != null && version != null && storedVersion != version
      val lengthChanged = storedLength != C.LENGTH_UNSET.toLong() && totalLength != null && totalLength != storedLength
      if (!versionChanged && !lengthChanged) return

      cache.removeResource(key)
      val mutations = ContentMetadataMutations()
      if (version != null) mutations.set(METADATA_VERSION, version) else mutations.remove(METADATA_VERSION)
      cache.applyContentMetadataMutations(key, mutations)
    } catch (_: IOException) {
      // No connection, or the cache can't be read: play what is there.
    }
  }
}

/**
 * Media3's [androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor] with a limit that
 * can change at runtime. SimpleCache calls every method under its own lock; [trim] must be
 * called under that lock too.
 */
@OptIn(UnstableApi::class)
private class ResizableLruEvictor(@Volatile var maxBytes: Long) : CacheEvictor {
  private val leastRecentlyUsed = TreeSet<CacheSpan> { lhs, rhs ->
    when {
      lhs.lastTouchTimestamp < rhs.lastTouchTimestamp -> -1
      lhs.lastTouchTimestamp > rhs.lastTouchTimestamp -> 1
      else -> lhs.compareTo(rhs)
    }
  }
  private var currentSize = 0L

  fun trim(cache: Cache) {
    evict(cache, 0)
  }

  override fun requiresCacheSpanTouches(): Boolean = true

  override fun onCacheInitialized() {}

  override fun onStartFile(cache: Cache, key: String, position: Long, length: Long) {
    if (length != C.LENGTH_UNSET.toLong()) evict(cache, length)
  }

  override fun onSpanAdded(cache: Cache, span: CacheSpan) {
    leastRecentlyUsed.add(span)
    currentSize += span.length
    evict(cache, 0)
  }

  override fun onSpanRemoved(cache: Cache, span: CacheSpan) {
    leastRecentlyUsed.remove(span)
    currentSize -= span.length
  }

  override fun onSpanTouched(cache: Cache, oldSpan: CacheSpan, newSpan: CacheSpan) {
    onSpanRemoved(cache, oldSpan)
    onSpanAdded(cache, newSpan)
  }

  private fun evict(cache: Cache, requiredSpace: Long) {
    while (currentSize + requiredSpace > maxBytes && leastRecentlyUsed.isNotEmpty()) {
      val span = leastRecentlyUsed.first()
      cache.removeSpan(span)
      // A span the cache no longer knows is not reported back as removed: forget it here, so
      // that the loop cannot spin on it.
      if (leastRecentlyUsed.firstOrNull() === span) onSpanRemoved(cache, span)
    }
  }
}
