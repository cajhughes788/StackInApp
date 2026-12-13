import Foundation
import Capacitor
import Speech
import AVFoundation

// Voice entry's listener (frontend/plugins/NativeSpeech.ts). Turns speech into
// text with Apple's speech recognition — on the phone itself when the iPhone
// supports it — and hands back only the text. 521 never receives audio.
//
// Why our own plugin instead of a community one: it passes word hints
// (payment names, the person's positions) so "Zelle" isn't heard as "sell",
// asks for on-phone recognition, can stop by itself after a pause (or only
// when told to: silenceMs 0), restarts recognition if iPhone ends it early
// so nothing said is lost, and gives the microphone back so paused music resumes.
//
// Events: "partial" { text } while listening; "quiet" { quiet } when no new
// words have come for pauseMs after some words, and again when they do;
// "finished" { text, reason }
// once, when listening ends (reason: silence, stopped, limit, final,
// interrupted, error). cancel() ends without a "finished" event.

@objc(NativeSpeechPlugin)
public class NativeSpeechPlugin: CAPPlugin, CAPBridgedPlugin {
  public let identifier = "NativeSpeechPlugin"
  public let jsName = "NativeSpeech"
  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "speak", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "stopSpeaking", returnType: CAPPluginReturnPromise)
  ]

  private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
  private let audioEngine = AVAudioEngine()
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var latestText = ""
  // After a pause Apple's recognizer closes what it heard and starts over:
  // later results hold only the words since the pause. heardBefore keeps the
  // closed stretches; chunkText is the stretch being heard now.
  private var heardBefore = ""
  private var chunkText = ""
  private var stretchClosed = false
  // After some words, this long quiet is a pause; the screen then points to
  // Done (it doesn't stop listening).
  private var pauseMs = 3000
  private var paused = false
  // The last time the words changed. The pause goes by words, not sound: a
  // noisy room never goes quiet, but it doesn't make words.
  private var lastWordsAt: CFTimeInterval = 0
  private var hints: [String] = []
  // Which recognition run is current; results from an ended run are ignored.
  private var generation = 0
  // Runs in a row that ended within a second of starting.
  private var quickEnds = 0
  private var runStartedAt: CFTimeInterval = 0
  // Hands microphone sound to the current run (the tap runs on the audio thread).
  private let feed = AudioFeed()
  private var active = false
  private var silenceMs = 2500
  private var firstWordsMs = 8000
  private var limitTimer: DispatchWorkItem?
  // When listening started, and the last time we heard talking: new words, or
  // sound clearly louder than the room.
  private var startedAt: CFTimeInterval = 0
  private var lastHeardAt: CFTimeInterval = 0
  // The room's quiet level in dB. It drops at once to quieter sound and creeps
  // up slowly, so steady noise (a fan, a busy bar) stops counting as talking.
  private var roomLevelDb: Float = -50
  private var checkTimer: Timer?
  private var interruptionObserver: NSObjectProtocol?
  // Ask 521 reads its answer aloud with the iPhone's own voice (on the phone).
  private let synthesizer = AVSpeechSynthesizer()

  override public func load() {
    synthesizer.delegate = self
    // A call or Siri taking the microphone ends listening with what was heard.
    interruptionObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.finish(reason: "interrupted")
    }
  }

  deinit {
    if let interruptionObserver {
      NotificationCenter.default.removeObserver(interruptionObserver)
    }
  }

  // MARK: - Permissions

  private func speechPermission() -> String {
    switch SFSpeechRecognizer.authorizationStatus() {
    case .authorized: return "granted"
    case .notDetermined: return "prompt"
    default: return "denied"
    }
  }

  private func microphonePermission() -> String {
    if #available(iOS 17.0, *) {
      switch AVAudioApplication.shared.recordPermission {
      case .granted: return "granted"
      case .undetermined: return "prompt"
      default: return "denied"
      }
    }
    switch AVAudioSession.sharedInstance().recordPermission {
    case .granted: return "granted"
    case .undetermined: return "prompt"
    default: return "denied"
    }
  }

  private func requestMicrophone(_ completion: @escaping (Bool) -> Void) {
    if #available(iOS 17.0, *) {
      AVAudioApplication.requestRecordPermission(completionHandler: completion)
    } else {
      AVAudioSession.sharedInstance().requestRecordPermission(completion)
    }
  }

  @objc func getStatus(_ call: CAPPluginCall) {
    call.resolve([
      "available": recognizer?.isAvailable ?? false,
      "onDevice": recognizer?.supportsOnDeviceRecognition ?? false,
      "speech": speechPermission(),
      "microphone": microphonePermission()
    ])
  }

  // Speech first, then microphone — iOS shows each question once.
  @objc override public func requestPermissions(_ call: CAPPluginCall) {
    SFSpeechRecognizer.requestAuthorization { status in
      DispatchQueue.main.async {
        guard status == .authorized else {
          call.resolve(["granted": false])
          return
        }
        self.requestMicrophone { granted in
          DispatchQueue.main.async {
            call.resolve(["granted": granted])
          }
        }
      }
    }
  }

  // MARK: - Speaking

  // speak({ text }): reads a short answer aloud. Not while listening.
  @objc func speak(_ call: CAPPluginCall) {
    let text = (call.getString("text") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, text.count <= 600 else {
      call.reject("Nothing to read")
      return
    }
    DispatchQueue.main.async {
      guard !self.active else {
        call.reject("Listening")
        return
      }
      self.synthesizer.stopSpeaking(at: .immediate)
      do {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        try session.setActive(true)
      } catch {
        // Reads anyway with whatever audio setup there is.
      }
      let utterance = AVSpeechUtterance(string: text)
      utterance.voice = AVSpeechSynthesisVoice(language: "en-US")
      utterance.rate = AVSpeechUtteranceDefaultSpeechRate
      self.synthesizer.speak(utterance)
      call.resolve()
    }
  }

  @objc func stopSpeaking(_ call: CAPPluginCall) {
    DispatchQueue.main.async {
      self.synthesizer.stopSpeaking(at: .immediate)
      call.resolve()
    }
  }

  // Gives the audio back once reading ends, so other sound comes back up.
  fileprivate func speakingEnded() {
    if !active {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  // MARK: - Listening

  @objc func start(_ call: CAPPluginCall) {
    DispatchQueue.main.async {
      // Talking over an answer being read stops the reading.
      self.synthesizer.stopSpeaking(at: .immediate)
      guard !self.active else {
        call.reject("Already listening")
        return
      }
      guard self.speechPermission() == "granted", self.microphonePermission() == "granted" else {
        call.reject("permission denied")
        return
      }
      guard let recognizer = self.recognizer, recognizer.isAvailable else {
        call.reject("Speech recognition isn't available right now")
        return
      }

      // 0 turns a timer off: listening then lasts until stop() (or limitMs).
      self.silenceMs = call.getInt("silenceMs") ?? 2500
      self.firstWordsMs = call.getInt("firstWordsMs") ?? 8000
      let limitMs = call.getInt("limitMs") ?? 55000
      self.pauseMs = call.getInt("pauseMs") ?? 3000
      self.hints = Array((call.getArray("hints", String.self) ?? []).prefix(100))

      do {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .measurement, options: [.duckOthers])
        try session.setActive(true, options: .notifyOthersOnDeactivation)

        let input = self.audioEngine.inputNode
        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { [weak self] buffer, _ in
          guard let self else { return }
          self.feed.append(buffer)
          let level = NativeSpeechPlugin.levelDb(buffer)
          DispatchQueue.main.async { self.noteSound(level) }
        }
        self.audioEngine.prepare()
        try self.audioEngine.start()

        self.latestText = ""
        self.heardBefore = ""
        self.chunkText = ""
        self.stretchClosed = false
        self.paused = false
        self.quickEnds = 0
        self.startedAt = CACurrentMediaTime()
        self.lastHeardAt = self.startedAt
        self.roomLevelDb = -50
        self.active = true
        let onDevice = self.beginRecognition(recognizer)

        // Checks a few times a second whether they've finished talking.
        let check = Timer(timeInterval: 0.2, repeats: true) { [weak self] _ in self?.checkFinished() }
        RunLoop.main.add(check, forMode: .common)
        self.checkTimer = check
        if limitMs > 0 {
          let limit = DispatchWorkItem { [weak self] in self?.finish(reason: "limit") }
          self.limitTimer = limit
          DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(limitMs), execute: limit)
        }

        call.resolve(["onDevice": onDevice])
      } catch {
        self.teardown()
        call.reject("Couldn't start the microphone", nil, error)
      }
    }
  }

  // One recognition run over the microphone sound. iPhone can end a run by
  // itself (a long pause, its own time limit); while still listening, a new
  // run picks up where it ended and keeps everything heard before.
  @discardableResult
  private func beginRecognition(_ recognizer: SFSpeechRecognizer) -> Bool {
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.taskHint = .dictation
    request.contextualStrings = hints
    if recognizer.supportsOnDeviceRecognition {
      request.requiresOnDeviceRecognition = true
    }
    generation += 1
    let run = generation
    runStartedAt = CACurrentMediaTime()
    self.request = request
    feed.set(request)
    task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      DispatchQueue.main.async {
        guard let self, self.active, run == self.generation else { return }
        if let result {
          let text = self.joinHeard(result)
          if !text.isEmpty && text != self.latestText {
            self.latestText = text
            self.notifyListeners("partial", data: ["text": text])
            self.lastHeardAt = CACurrentMediaTime()
            self.lastWordsAt = self.lastHeardAt
          }
          if result.isFinal { self.runEnded() }
        } else if error != nil {
          self.runEnded()
        }
      }
    }
    return request.requiresOnDeviceRecognition
  }

  // A run ended without the person stopping: keep its words and start another.
  private func runEnded() {
    guard active else { return }
    heardBefore = NativeSpeechPlugin.join(heardBefore, chunkText)
    chunkText = ""
    stretchClosed = false
    quickEnds = CACurrentMediaTime() - runStartedAt < 1 ? quickEnds + 1 : 0
    // Runs failing as soon as they start: recognition isn't working.
    guard quickEnds <= 3, let recognizer, recognizer.isAvailable else {
      finish(reason: latestText.isEmpty ? "error" : "final")
      return
    }
    feed.set(nil)
    request?.endAudio()
    task?.cancel()
    beginRecognition(recognizer)
  }

  // The whole transcript so far: the closed stretches plus the one being heard.
  private func joinHeard(_ result: SFSpeechRecognitionResult) -> String {
    let now = result.bestTranscription.formattedString
    let closed = stretchClosed && !NativeSpeechPlugin.continues(previous: chunkText, next: now)
    if closed || NativeSpeechPlugin.startsOver(previous: chunkText, next: now) {
      heardBefore = NativeSpeechPlugin.join(heardBefore, chunkText)
    }
    chunkText = now
    // A result with metadata ends its stretch (iOS 14.5+). Whether the next
    // result starts over or carries on is judged when it comes.
    if #available(iOS 14.5, *) {
      stretchClosed = result.speechRecognitionMetadata != nil
    }
    return NativeSpeechPlugin.join(heardBefore, chunkText)
  }

  private static func join(_ first: String, _ second: String) -> String {
    if first.isEmpty { return second }
    if second.isEmpty { return first }
    return first + " " + second
  }

  private static func words(_ s: String) -> [String] {
    s.lowercased()
      .components(separatedBy: .whitespacesAndNewlines)
      .map { $0.trimmingCharacters(in: .punctuationCharacters) }
      .filter { !$0.isEmpty }
  }

  // The new text still holds all the earlier words, in order, at its start.
  private static func continues(previous: String, next: String) -> Bool {
    let before = words(previous)
    let after = words(next)
    return after.count >= before.count && Array(after.prefix(before.count)) == before
  }

  // Whether the recognizer dropped the earlier words and started over without
  // saying so: the new text is shorter and its first words differ.
  // Ordinary corrections keep the start.
  private static func startsOver(previous: String, next: String) -> Bool {
    let before = words(previous)
    let after = words(next)
    guard before.count >= 3, !after.isEmpty, after.count < before.count else { return false }
    if after[0] != before[0] { return true }
    return after.count >= 2 && after[1] != before[1]
  }

  // Done: end now and hand back what was heard.
  @objc func stop(_ call: CAPPluginCall) {
    DispatchQueue.main.async {
      self.finish(reason: "stopped")
      call.resolve()
    }
  }

  // End now and drop what was heard.
  @objc func cancel(_ call: CAPPluginCall) {
    DispatchQueue.main.async {
      self.active = false
      self.teardown()
      call.resolve()
    }
  }

  // Loudness of one slice of microphone sound, in dB (about -160 to 0).
  private static func levelDb(_ buffer: AVAudioPCMBuffer) -> Float {
    guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return -160 }
    let count = Int(buffer.frameLength)
    var sum: Float = 0
    for index in 0..<count {
      sum += samples[index] * samples[index]
    }
    return 20 * log10(max(sqrt(sum / Float(count)), 1e-8))
  }

  private func noteSound(_ levelDb: Float) {
    guard active else { return }
    if levelDb < roomLevelDb {
      roomLevelDb = levelDb
    } else {
      roomLevelDb += min(levelDb - roomLevelDb, 0.03)
    }
    // Talking: clearly louder than the room, and not near-silence.
    if levelDb > roomLevelDb + 10 && levelDb > -60 {
      lastHeardAt = CACurrentMediaTime()
    }
  }

  // Finished when, after some words, there's been neither new words nor
  // talking-level sound for silenceMs; or nothing said at all for firstWordsMs.
  private func checkFinished() {
    guard active else { return }
    let now = CACurrentMediaTime()
    let isPaused = !latestText.isEmpty && pauseMs > 0 && now - lastWordsAt >= Double(pauseMs) / 1000
    if isPaused != paused {
      paused = isPaused
      notifyListeners("quiet", data: ["quiet": isPaused])
    }
    if latestText.isEmpty {
      if firstWordsMs > 0 && now - startedAt >= Double(firstWordsMs) / 1000 { finish(reason: "silence") }
    } else if silenceMs > 0 && now - lastHeardAt >= Double(silenceMs) / 1000 {
      finish(reason: "silence")
    }
  }

  private func finish(reason: String) {
    guard active else { return }
    active = false
    let text = latestText
    teardown()
    notifyListeners("finished", data: ["text": text, "reason": reason])
  }

  // Stops the microphone and gives it back, so other audio resumes.
  private func teardown() {
    checkTimer?.invalidate()
    checkTimer = nil
    limitTimer?.cancel()
    limitTimer = nil
    if audioEngine.isRunning {
      audioEngine.stop()
    }
    audioEngine.inputNode.removeTap(onBus: 0)
    feed.set(nil)
    request?.endAudio()
    task?.cancel()
    request = nil
    task = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}

// The current recognition request, safe to reach from the audio thread.
private final class AudioFeed {
  private let lock = NSLock()
  private var request: SFSpeechAudioBufferRecognitionRequest?

  func set(_ request: SFSpeechAudioBufferRecognitionRequest?) {
    lock.lock()
    self.request = request
    lock.unlock()
  }

  func append(_ buffer: AVAudioPCMBuffer) {
    lock.lock()
    let current = request
    lock.unlock()
    current?.append(buffer)
  }
}

extension NativeSpeechPlugin: AVSpeechSynthesizerDelegate {
  public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    speakingEnded()
  }

  public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    speakingEnded()
  }
}
