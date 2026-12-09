import AVFoundation
import Foundation
import ObjectiveC

private var MP4SubtitleLoaderAssociatedKey: UInt8 = 0

/// Serves a progressive MP4/MOV with subtitle tracks added by `MP4SubtitleMuxer`: the file's own
/// bytes come from its URL, the appended ones from memory. The asset then has subtitle tracks of
/// its own, so the native controls list them.
final class MP4SubtitleLoader: NSObject {
  struct Subtitle: Sendable {
    let url: URL
    let label: String
    let language: String
  }

  private static let scheme = "rnv-mp4-subtitles"
  private static let maxMoovSize: Int64 = 32 << 20
  // Far above any file; each one outside the first bytes is a request
  private static let maxBoxes = 64
  private let queue = DispatchQueue(
    label: "com.nitro.MP4SubtitleLoader.queue", qos: .userInitiated)

  private let url: URL
  private let headers: [String: String]
  private let fileLength: Int64
  private let isQuickTime: Bool
  private let tail: Data
  private let patchOffset: Int64

  private final class Job {
    let request: AVAssetResourceLoadingRequest
    var position: Int64
    let end: Int64
    var task: URLSessionDataTask?
    /// Since when the network has given nothing for this job.
    var failingSince: Date?

    init(request: AVAssetResourceLoadingRequest, position: Int64, end: Int64) {
      self.request = request
      self.position = position
      self.end = end
    }
  }

  // Only on `queue`
  private var retriesFailures = false
  private var jobs: [Job] = []
  private var session: URLSession?

  private var totalLength: Int64 { fileLength + Int64(tail.count) }

  private init(
    url: URL, headers: [String: String], fileLength: Int64, isQuickTime: Bool,
    result: MP4SubtitleMuxer.Result
  ) {
    self.url = url
    self.headers = headers
    self.fileLength = fileLength
    self.isQuickTime = isQuickTime
    self.tail = result.tail
    self.patchOffset = result.patchOffset
  }

  deinit {
    session?.invalidateAndCancel()
  }

  // MARK: - Creating the asset

  /// `nil` when the file or a subtitle cannot be used this way; the caller then falls back.
  static func makeAsset(
    url: URL, headers: [String: String], subtitles: [Subtitle]
  ) async -> AVURLAsset? {
    guard ["http", "https", "file"].contains(url.scheme?.lowercased() ?? ""),
      let source = await Source(url: url, headers: headers), let moov = await source.findMoov()
    else { return nil }

    let files = await withTaskGroup(of: (Int, Data?).self) { group in
      for (index, subtitle) in subtitles.enumerated() {
        group.addTask { (index, await source.load(subtitle.url)) }
      }
      return await group.reduce(into: [Int: Data]()) { $0[$1.0] = $1.1 }
    }
    var tracks: [MP4SubtitleMuxer.Track] = []
    for (index, subtitle) in subtitles.enumerated() {
      guard let data = files[index], let text = String(data: data, encoding: .utf8),
        text.contains("WEBVTT")
      else { return nil }
      let cues = MP4SubtitleMuxer.parseWebVTT(text)
      guard !cues.isEmpty else { return nil }
      tracks.append(
        .init(
          label: subtitle.label, language: subtitle.language,
          header: MP4SubtitleMuxer.webVTTHeader(text), cues: cues))
    }

    guard
      let result = MP4SubtitleMuxer.mux(
        moov: moov.data, moovOffset: moov.offset, fileLength: source.length, tracks: tracks),
      var components = URLComponents(url: url, resolvingAgainstBaseURL: true)
    else { return nil }
    components.scheme = scheme
    guard let customURL = components.url else { return nil }

    let loader = MP4SubtitleLoader(
      url: url, headers: headers, fileLength: source.length, isQuickTime: moov.isQuickTime,
      result: result)
    let asset = AVURLAsset(url: customURL)
    asset.resourceLoader.setDelegate(loader, queue: loader.queue)
    // The resource loader holds its delegate weakly
    objc_setAssociatedObject(
      asset, &MP4SubtitleLoaderAssociatedKey, loader, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    return asset
  }

  /// Reads parts of the file before it is played, to find its `moov`.
  private struct Source {
    let url: URL
    let headers: [String: String]
    let length: Int64
    private let start: Data
    private static let chunk: Int64 = 64 << 10

    init?(url: URL, headers: [String: String]) async {
      self.url = url
      self.headers = headers
      if url.isFileURL {
        guard let handle = try? FileHandle(forReadingFrom: url),
          let end = try? handle.seekToEnd(), (try? handle.seek(toOffset: 0)) != nil,
          let data = try? handle.read(upToCount: Int(Self.chunk))
        else { return nil }
        length = Int64(end)
        start = data
        return
      }
      guard let (data, response) = await Self.firstBytes(url, headers, from: 0, to: Self.chunk - 1),
        let total = response.value(forHTTPHeaderField: "Content-Range")?
          .components(separatedBy: "/").last,
        let totalLength = Int64(total)
      else { return nil }
      length = totalLength
      start = data
    }

    func findMoov() async -> (data: Data, offset: Int64, isQuickTime: Bool)? {
      guard let first = MP4SubtitleMuxer.boxHeader(start, 0), first.type == "ftyp", start.count >= 12
      else { return nil }
      let isQuickTime = start.subdata(in: 8..<12) == Data("qt  ".utf8)
      var offset: Int64 = 0
      var found: (data: Data, offset: Int64)?
      var boxes = 0
      // The last box must end with the file, or the appended ones would become part of it
      while offset < length {
        boxes += 1
        guard boxes <= MP4SubtitleLoader.maxBoxes else { return nil }
        guard let head = await read(from: offset, count: min(16, length - offset)),
          let box = MP4SubtitleMuxer.boxHeader(head, 0), box.size >= box.headerSize
        else { return nil }
        let size = Int64(box.size)
        guard box.type != "moof", offset + size <= length else { return nil }
        if box.type == "moov" {
          guard found == nil, size <= MP4SubtitleLoader.maxMoovSize,
            let data = await read(from: offset, count: size)
          else { return nil }
          found = (data, offset)
        }
        offset += size
      }
      return found.map { ($0.data, $0.offset, isQuickTime) }
    }

    private func read(from offset: Int64, count: Int64) async -> Data? {
      let end = offset + count
      if end <= Int64(start.count) {
        return start.subdata(in: Int(offset)..<Int(end))
      }
      let data: Data?
      if url.isFileURL {
        guard let handle = try? FileHandle(forReadingFrom: url),
          (try? handle.seek(toOffset: UInt64(offset))) != nil
        else { return nil }
        data = try? handle.read(upToCount: Int(count))
      } else {
        // The server has answered with a range before, so it does not send the whole file
        let request = MP4SubtitleLoader.rangeRequest(url, headers, from: offset, to: end - 1)
        let answer = try? await URLSession.shared.data(for: request)
        data = (answer?.1 as? HTTPURLResponse)?.statusCode == 206 ? answer?.0 : nil
      }
      return data.flatMap { Int64($0.count) == count ? $0 : nil }
    }

    func load(_ url: URL) async -> Data? {
      if url.isFileURL { return try? Data(contentsOf: url) }
      var request = URLRequest(url: url)
      headers.forEach { request.setValue($1, forHTTPHeaderField: $0) }
      guard let (data, response) = try? await URLSession.shared.data(for: request),
        (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false
      else { return nil }
      return data
    }

    private static func firstBytes(
      _ url: URL, _ headers: [String: String], from: Int64, to: Int64
    ) async -> (Data, HTTPURLResponse)? {
      let request = MP4SubtitleLoader.rangeRequest(url, headers, from: from, to: to)
      // Not data(for:): a server without ranges would send the whole file
      guard let (bytes, response) = try? await URLSession.shared.bytes(for: request),
        let http = response as? HTTPURLResponse, http.statusCode == 206
      else { return nil }
      var data = Data()
      data.reserveCapacity(Int(to - from + 1))
      do {
        for try await byte in bytes {
          data.append(byte)
          // A server may answer with more than it was asked for
          if data.count > to - from { break }
        }
      } catch {
        return nil
      }
      return (data, http)
    }
  }

  private static func rangeRequest(
    _ url: URL, _ headers: [String: String], from: Int64, to: Int64
  ) -> URLRequest {
    var request = URLRequest(url: url)
    headers.forEach { request.setValue($1, forHTTPHeaderField: $0) }
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    request.setValue("bytes=\(from)-\(to)", forHTTPHeaderField: "Range")
    request.cachePolicy = .reloadIgnoringLocalCacheData
    return request
  }

  static func title(of option: AVMediaSelectionOption) -> String? {
    option.commonMetadata.first { $0.commonKey == .commonKeyTitle }?.stringValue
  }

  static func isServing(_ asset: AVAsset) -> Bool {
    loader(of: asset) != nil
  }

  /// From now on a lost connection is waited out. Before that, while the asset loads, a failure
  /// is reported at once, so that the caller can fall back.
  static func waitOutFailures(of asset: AVAsset) {
    guard let loader = loader(of: asset) else { return }
    loader.queue.async { loader.retriesFailures = true }
  }

  private static func loader(of asset: AVAsset) -> MP4SubtitleLoader? {
    objc_getAssociatedObject(asset, &MP4SubtitleLoaderAssociatedKey) as? MP4SubtitleLoader
  }

  // MARK: - Serving a request

  private func advance(_ job: Job) {
    guard jobs.contains(where: { $0 === job }) else { return }
    if job.position >= job.end {
      finish(job, error: nil)
    } else if job.position >= fileLength {
      let from = Int(job.position - fileLength)
      let to = Int(min(job.end, totalLength) - fileLength)
      job.request.dataRequest?.respond(with: tail.subdata(in: from..<to))
      job.position = job.end
      finish(job, error: nil)
    } else if url.isFileURL {
      readFile(job)
    } else {
      let task = networkSession().dataTask(
        with: Self.rangeRequest(url, headers, from: job.position, to: min(job.end, fileLength) - 1))
      job.task = task
      task.resume()
    }
  }

  /// One piece at a time, so a cancelled request stops being read.
  private func readFile(_ job: Job) {
    let count = Int(min(min(job.end, fileLength) - job.position, 256 << 10))
    do {
      let handle = try FileHandle(forReadingFrom: url)
      defer { try? handle.close() }
      try handle.seek(toOffset: UInt64(job.position))
      guard let data = try handle.read(upToCount: count), !data.isEmpty else {
        throw URLError(.cannotParseResponse)
      }
      respond(job, with: data)
      queue.async { [weak self] in self?.advance(job) }
    } catch {
      finish(job, error: error)
    }
  }

  private func respond(_ job: Job, with data: Data) {
    var data = data
    // `moov` becomes `free`: the one at the end replaces it
    for (index, byte) in Data("free".utf8).enumerated() {
      let offset = patchOffset + Int64(index) - job.position
      if offset >= 0, offset < Int64(data.count) {
        data[data.startIndex + Int(offset)] = byte
      }
    }
    job.request.dataRequest?.respond(with: data)
    job.position += Int64(data.count)
  }

  private func finish(_ job: Job, error: Error?) {
    guard let index = jobs.firstIndex(where: { $0 === job }) else { return }
    jobs.remove(at: index)
    job.task?.cancel()
    guard !job.request.isCancelled else { return }
    if let error {
      job.request.finishLoading(with: error)
    } else {
      job.request.finishLoading()
    }
  }

  private func networkSession() -> URLSession {
    if let session { return session }
    let operationQueue = OperationQueue()
    operationQueue.underlyingQueue = queue
    operationQueue.maxConcurrentOperationCount = 1
    let configuration = URLSessionConfiguration.default
    configuration.urlCache = nil
    // A session holds its delegate until it is invalidated, so it gets a proxy
    let created = URLSession(
      configuration: configuration, delegate: SessionDelegate(loader: self),
      delegateQueue: operationQueue)
    session = created
    return created
  }

  fileprivate func received(_ response: URLResponse, for task: URLSessionDataTask) -> Bool {
    guard let job = jobs.first(where: { $0.task === task }) else { return false }
    let http = response as? HTTPURLResponse
    let isAnswer: Bool
    if http?.statusCode == 206 {
      // "bytes 0-65535/1234567": the part asked for, of the file that was read before
      let range = http?.value(forHTTPHeaderField: "Content-Range") ?? ""
      isAnswer =
        range.lowercased().hasPrefix("bytes \(job.position)-")
        && (range.hasSuffix("/\(fileLength)") || range.hasSuffix("/*"))
    } else {
      // Some servers answer so when the range is the whole file
      isAnswer =
        http?.statusCode == 200 && job.position == 0 && job.end >= fileLength
        && response.expectedContentLength == fileLength
    }
    guard isAnswer else {
      finish(job, error: URLError(.badServerResponse))
      return false
    }
    return true
  }

  fileprivate func received(_ data: Data, for task: URLSessionDataTask) {
    guard let job = jobs.first(where: { $0.task === task }) else { return }
    job.failingSince = nil
    respond(job, with: data)
  }

  fileprivate func completed(_ task: URLSessionTask, error: Error?) {
    guard let job = jobs.first(where: { $0.task === task }) else { return }
    job.task = nil
    if job.position >= min(job.end, fileLength) {
      advance(job)
    } else {
      retry(job, after: error ?? URLError(.networkConnectionLost))
    }
  }

  private static let maxFailingTime: TimeInterval = 300
  private static let lostConnection: Set<URLError.Code> = [
    .timedOut, .cannotFindHost, .cannotConnectToHost, .networkConnectionLost, .dnsLookupFailed,
    .notConnectedToInternet, .internationalRoamingOff, .callIsActive, .dataNotAllowed,
  ]

  /// AVFoundation stops asking for a file after a few failed requests and then waits forever, so a
  /// request stays open until the network is back or AVFoundation cancels it.
  private func retry(_ job: Job, after error: Error) {
    let since = job.failingSince ?? Date()
    job.failingSince = since
    let elapsed = Date().timeIntervalSince(since)
    guard retriesFailures, elapsed < Self.maxFailingTime,
      let code = (error as? URLError)?.code, Self.lostConnection.contains(code)
    else {
      finish(job, error: error)
      return
    }
    queue.asyncAfter(deadline: .now() + min(max(elapsed, 0.5), 5)) { [weak self] in
      self?.advance(job)
    }
  }
}

extension MP4SubtitleLoader: AVAssetResourceLoaderDelegate {
  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader,
    shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest
  ) -> Bool {
    if let information = loadingRequest.contentInformationRequest {
      information.contentType =
        (isQuickTime ? AVFileType.mov : AVFileType.mp4).rawValue
      information.contentLength = totalLength
      information.isByteRangeAccessSupported = true
    }
    guard let dataRequest = loadingRequest.dataRequest else {
      loadingRequest.finishLoading()
      return true
    }
    let start = max(dataRequest.currentOffset, dataRequest.requestedOffset)
    let end =
      dataRequest.requestsAllDataToEndOfResource
      ? totalLength
      : min(dataRequest.requestedOffset + Int64(dataRequest.requestedLength), totalLength)
    let job = Job(request: loadingRequest, position: start, end: end)
    jobs.append(job)
    advance(job)
    return true
  }

  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader,
    didCancel loadingRequest: AVAssetResourceLoadingRequest
  ) {
    guard let job = jobs.first(where: { $0.request === loadingRequest }) else { return }
    finish(job, error: nil)
  }
}

private final class SessionDelegate: NSObject, URLSessionDataDelegate {
  private weak var loader: MP4SubtitleLoader?

  init(loader: MP4SubtitleLoader) {
    self.loader = loader
  }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    completionHandler(loader?.received(response, for: dataTask) == true ? .allow : .cancel)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    loader?.received(data, for: dataTask)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    loader?.completed(task, error: error)
  }
}
