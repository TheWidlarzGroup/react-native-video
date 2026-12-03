export type LibraryError =
  | 'library/deallocated'
  | 'library/application-context-not-found'
  /** A source with `drm` was loaded, but no DRM plugin (such as `@react-native-video/drm`) is enabled. */
  | 'library/drm-plugin-not-found';

/**
 * Errors reported by the player.
 *
 * `player/playback-failed`: the native player failed after loading started (e.g. HTTP 404,
 * network loss, decoder failure). `message` holds the platform code and description:
 * ExoPlayer `errorCodeName` on Android; `NSError` domain, code and description on iOS.
 * Delivered through `onError`.
 */
export type PlayerError =
  | 'player/released'
  | 'player/not-initialized'
  | 'player/asset-not-initialized'
  | 'player/invalid-source'
  /** iOS: the `uri` of an entry in `externalSubtitles` is not a valid URL. */
  | 'player/invalid-track-url'
  /** Android: two durations in `bufferConfig` contradict each other (e.g. `minBufferMs` over `maxBufferMs`). */
  | 'player/invalid-buffer-config'
  | 'player/playback-failed'
  /**
   * `generateThumbnails` could not take a frame: the source has no video track the platform
   * can read frames from (an HLS or DASH stream on Android, HLS on iOS, DRM), the time is
   * invalid, or the image could not be saved. `message` holds the platform reason.
   */
  | 'player/thumbnail-failed'
  /**
   * The load did not run to completion: a newer `initialize()`/`preload()`/
   * `replaceSourceAsync()` superseded it, or the native player had been released (for
   * example by `replaceSourceAsync(null)`). The promise rejects either way; a load
   * superseded from JS is not reported to `onError`, a released player is.
   */
  | 'player/cancelled';

export type SourceError =
  | 'source/invalid-uri'
  | 'source/photo-library-asset-not-found'
  | 'source/missing-read-file-permission'
  | 'source/file-does-not-exist'
  | 'source/failed-to-initialize-asset'
  | 'source/unsupported-content-type'
  /** The source load was cancelled (a newer load, or the source was released). */
  | 'source/cancelled';

export type VideoViewError =
  | 'view/not-found'
  | 'view/deallocated'
  | 'view/picture-in-picture-not-supported';

export type WebError =
  | 'web/aborted'
  | 'web/network'
  | 'web/decode'
  | 'web/unsupported-source';

export type UnknownError = 'unknown/unknown';

export type VideoErrorCode =
  | LibraryError
  | PlayerError
  | SourceError
  | VideoViewError
  | WebError
  | UnknownError;

export class VideoError<TCode extends VideoErrorCode> extends Error {
  private readonly _code: TCode;
  private readonly _message: string;
  private readonly _stack?: string;

  public get code(): TCode {
    return this._code;
  }
  public get message(): string {
    return this._message;
  }

  public get stack(): string | undefined {
    return this._stack;
  }

  /**
   * @internal
   */
  constructor(code: TCode, message: string, stack?: string) {
    super(`[${code}]: ${message}`);
    super.name = `[ReactNativeVideo] ${code}`;
    super.message = message;
    try {
      super.stack = stack;
    } catch {
      // V8 (Chrome, Node) gives every Error its own `stack` that this assignment cannot
      // redefine ("Cannot redefine property: stack"). Without the catch the constructor
      // threw, so no VideoError could be created on the web in Chrome. The engine's own
      // stack stays.
    }
    this._code = code;
    this._message = message;
    this._stack = stack;
  }

  public toString(): string {
    let string = `[${this.code}]: ${this.message}`;
    return string;
  }
}

export class VideoComponentError extends VideoError<VideoViewError> {}

// `web/*` codes are runtime errors too: the web player's `onError` sends them (docs/errors.md).
export class VideoRuntimeError extends VideoError<
  LibraryError | PlayerError | SourceError | WebError | UnknownError
> {}

// (...){%@(match[1])::(match[2])@%}(...)
// The message runs up to the first `@%}`, so it may contain `@` itself (e.g. a URL with
// credentials in a native error description).
const ENCODED_ERROR_REGEX = /\{%@([^:]+)::([\s\S]+?)@%\}/;

/**
 * Check if the message contains code and message
 */
const getCodeAndMessage = (
  message: string
): { code: string; message: string } | null => {
  const match = message.match(ENCODED_ERROR_REGEX);

  if (
    match &&
    match.length === 3 &&
    typeof match[1] === 'string' &&
    typeof match[2] === 'string'
  ) {
    return {
      code: match[1],
      message: match[2],
    };
  }
  return null;
};

/**
 * Check if the error has a stack property
 * If it does, it will try to parse the error message in the stack trace
 * and replace it with the proper code and message
 */
const maybeFixErrorStack = (error: object) => {
  if ('stack' in error && typeof error.stack === 'string') {
    const stack = error.stack;
    const match = stack.match(ENCODED_ERROR_REGEX);

    if (
      match &&
      match.length === 3 &&
      typeof match[1] === 'string' &&
      typeof match[2] === 'string'
    ) {
      // A replacer function, because a `$1` or `$&` in the message (an Android
      // `Player$1` class name) is special in a replacement string.
      error.stack = error.stack.replace(
        ENCODED_ERROR_REGEX,
        () => `[${match[1]}]: ${match[2]}`
      );
    }
  }
};

const isVideoError = (
  error: unknown
): error is { code: string; message: string } =>
  typeof error === 'object' &&
  error != null &&
  // @ts-expect-error error is still unknown
  typeof error.message === 'string' &&
  // @ts-expect-error error is still unknown
  getCodeAndMessage(error.message) != null;

const hasStack = (error: unknown): error is { stack: string } =>
  typeof error === 'object' &&
  error != null &&
  'stack' in error &&
  typeof error.stack === 'string';

/**
 * Tries to parse an error coming from native to a typed JS video error.
 * @param {VideoError} nativeError The native error instance. This is a JSON in the legacy native module architecture.
 * @returns A {@linkcode VideoRuntimeError} or {@linkcode VideoComponentError}, or the `nativeError` itself if it's not parsable
 * @method
 */
export const tryParseNativeVideoError = <T>(
  nativeError: T
): (VideoRuntimeError | VideoComponentError) | T => {
  if (isVideoError(nativeError)) {
    const result = getCodeAndMessage(nativeError.message);

    if (result == null) {
      return nativeError;
    }

    const { code, message } = result;

    maybeFixErrorStack(nativeError);

    if (code.startsWith('view')) {
      return new VideoComponentError(
        code as VideoViewError,
        message,
        hasStack(nativeError) ? nativeError.stack : undefined
      );
    }

    return new VideoRuntimeError(
      // @ts-expect-error the code is string, we narrow it down to TS union.
      code,
      message,
      hasStack(nativeError) ? nativeError.stack : undefined
    );
  }

  return nativeError;
};
