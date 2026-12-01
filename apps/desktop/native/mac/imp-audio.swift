// SPDX-License-Identifier: AGPL-3.0-only
// Som do compartilhamento de tela no Mac (macOS 14.2 ou mais novo, Core Audio "process tap").
//
//   imp-audio --self-pid <pid do app> [--include-window <CGWindowID>]
//
// Com --include-window: captura só o som do app dono da janela (e dos processos auxiliares dele:
// abas do Chrome, WebKit do Safari etc.). Sem ele (tela inteira): captura todo o som do Mac, menos o
// do próprio Office Impera (a call não volta para quem está falando).
//
// Saída padrão: cabeçalho "IMPA" + taxa (uint32 LE) e depois PCM 16 bits, estéreo, 48 kHz.
// Termina quando a entrada padrão fecha (o app parou de compartilhar ou foi fechado).
// Códigos de saída: 2 argumentos, 3 macOS antigo, 4 janela do próprio app, 5 janela não encontrada,
// 6 falha ao criar a captura.
import AppKit
import AudioToolbox
import CoreAudio
import CoreGraphics
import Darwin
import Foundation

let OUT_RATE = 48_000.0
let UNKNOWN = AudioObjectID(kAudioObjectUnknown)

func log(_ s: String) { FileHandle.standardError.write(Data(("imp-audio: " + s + "\n").utf8)) }
func die(_ s: String, _ code: Int32) -> Never {
  log(s)
  exit(code)
}

// ---------- argumentos ----------
var includeWindow: CGWindowID?
var selfPid: pid_t = 0
do {
  var args = CommandLine.arguments.dropFirst().makeIterator()
  while let a = args.next() {
    switch a {
    case "--include-window": includeWindow = args.next().flatMap { CGWindowID($0) }
    case "--self-pid": selfPid = args.next().flatMap { pid_t($0) } ?? 0
    default: break
    }
  }
}
if selfPid <= 0 { die("faltou --self-pid", 2) }

// ---------- processos ----------
func parentPid(_ pid: pid_t) -> pid_t {
  var info = kinfo_proc()
  var size = MemoryLayout<kinfo_proc>.stride
  var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
  guard sysctl(&mib, u_int(mib.count), &info, &size, nil, 0) == 0, size > 0 else { return 0 }
  return info.kp_eproc.e_ppid
}

/// Processo "responsável" (o app que abriu um serviço XPC, ex.: Safari → WebKit). API privada do
/// sistema, procurada em tempo de execução: se não existir, fica só a árvore de processos.
typealias ResponsibleFn = @convention(c) (pid_t) -> pid_t
let responsibleFor: ResponsibleFn? = {
  guard let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid") else { return nil }
  return unsafeBitCast(sym, to: ResponsibleFn.self)
}()

func belongs(_ pid: pid_t, to root: pid_t) -> Bool {
  if pid == root { return true }
  if let f = responsibleFor, f(pid) == root { return true }
  var p = pid
  for _ in 0..<16 {
    p = parentPid(p)
    if p <= 1 { return false }
    if p == root { return true }
  }
  return false
}

func ownerPid(ofWindow w: CGWindowID) -> pid_t? {
  guard let list = CGWindowListCopyWindowInfo([.optionIncludingWindow], w) as? [[String: Any]] else { return nil }
  for info in list {
    if let n = info[kCGWindowNumber as String] as? Int, n == Int(w), let p = info[kCGWindowOwnerPID as String] as? Int { return pid_t(p) }
  }
  return nil
}

// ---------- Core Audio ----------
func address(_ sel: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: sel, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
}

func readValue<T>(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector, _ initial: T) -> T? {
  var a = address(sel)
  var v = initial
  var size = UInt32(MemoryLayout<T>.size)
  return AudioObjectGetPropertyData(obj, &a, 0, nil, &size, &v) == noErr ? v : nil
}

func readString(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> String? {
  var a = address(sel)
  var v: Unmanaged<CFString>?
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  guard AudioObjectGetPropertyData(obj, &a, 0, nil, &size, &v) == noErr, let s = v else { return nil }
  return s.takeRetainedValue() as String
}

@available(macOS 14.2, *)
func processObjects() -> [AudioObjectID] {
  let system = AudioObjectID(kAudioObjectSystemObject)
  var a = address(kAudioHardwarePropertyProcessObjectList)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(system, &a, 0, nil, &size) == noErr, size > 0 else { return [] }
  var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(system, &a, 0, nil, &size, &ids) == noErr else { return [] }
  return ids
}

func defaultOutputUID() -> String? {
  guard let dev = readValue(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultOutputDevice, UNKNOWN), dev != UNKNOWN else { return nil }
  return readString(dev, kAudioDevicePropertyDeviceUID)
}

// ---------- saída (PCM 16 bits estéreo a 48 kHz) ----------
func writeAll(_ bytes: UnsafeRawBufferPointer) {
  var off = 0
  while off < bytes.count {
    let n = write(1, bytes.baseAddress! + off, bytes.count - off)
    if n <= 0 {
      if n < 0 && errno == EINTR { continue }
      exit(0) // o app fechou o cano: acabou o compartilhamento
    }
    off += n
  }
}

/// Converte o que o tap entrega (float, 1 ou mais canais, intercalado ou não, na taxa da saída de
/// som do Mac) para 16 bits estéreo a 48 kHz (interpolação linear).
final class Writer {
  private var inRate = OUT_RATE
  private var step = 1.0
  private var t = 0.0
  private var pl: Float = 0
  private var pr: Float = 0
  private var channels = 2
  private var interleaved = true
  private var out = [Int16]()

  func configure(_ f: AudioStreamBasicDescription) {
    inRate = f.mSampleRate > 0 ? f.mSampleRate : OUT_RATE
    step = inRate / OUT_RATE
    channels = max(1, Int(f.mChannelsPerFrame))
    interleaved = (f.mFormatFlags & AudioFormatFlags(kAudioFormatFlagIsNonInterleaved)) == 0
    t = 0
    pl = 0
    pr = 0
  }

  @inline(__always) private func sample(_ v: Float) -> Int16 {
    v.isNaN ? 0 : Int16(max(-1, min(1, v)) * 32767)
  }

  @inline(__always) private func emit(_ l: Float, _ r: Float) {
    out.append(sample(l))
    out.append(sample(r))
  }

  @inline(__always) private func push(_ l: Float, _ r: Float) {
    while t < 1.0 {
      let k = Float(t)
      emit(pl + (l - pl) * k, pr + (r - pr) * k)
      t += step
    }
    t -= 1.0
    pl = l
    pr = r
  }

  func consume(_ input: UnsafePointer<AudioBufferList>) {
    let abl = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
    guard abl.count > 0 else { return }
    out.removeAll(keepingCapacity: true)
    if interleaved {
      let b = abl[0]
      guard let d = b.mData?.assumingMemoryBound(to: Float.self) else { return }
      let ch = max(1, Int(b.mNumberChannels))
      let frames = Int(b.mDataByteSize) / (4 * ch)
      for i in 0..<frames {
        let l = d[i * ch]
        push(l, ch > 1 ? d[i * ch + 1] : l)
      }
    } else {
      guard let dl = abl[0].mData?.assumingMemoryBound(to: Float.self) else { return }
      let dr = abl.count > 1 ? abl[1].mData?.assumingMemoryBound(to: Float.self) ?? dl : dl
      let frames = Int(abl[0].mDataByteSize) / 4
      for i in 0..<frames { push(dl[i], dr[i]) }
    }
    if !out.isEmpty { out.withUnsafeBytes { writeAll($0) } }
  }
}

@available(macOS 14.2, *)
final class Capture {
  private var tapID = UNKNOWN
  private var aggID = UNKNOWN
  private var procID: AudioDeviceIOProcID?
  private let queue = DispatchQueue(label: "imp-audio.io", qos: .userInteractive)
  let writer = Writer()

  func start(processes: [AudioObjectID], exclude: Bool, outputUID: String) -> Bool {
    let list = processes.map { NSNumber(value: $0) }
    let desc = exclude ? CATapDescription(stereoGlobalTapButExcludeProcesses: list) : CATapDescription(stereoMixdownOfProcesses: list)
    desc.uuid = UUID()
    desc.muteBehavior = .unmuted
    var tap = UNKNOWN
    var err = AudioHardwareCreateProcessTap(desc, &tap)
    guard err == noErr else {
      log("tap \(err)")
      return false
    }
    tapID = tap
    let dict: [String: Any] = [
      kAudioAggregateDeviceNameKey: "office-imp-tela",
      kAudioAggregateDeviceUIDKey: UUID().uuidString,
      kAudioAggregateDeviceMainSubDeviceKey: outputUID,
      kAudioAggregateDeviceIsPrivateKey: true,
      kAudioAggregateDeviceIsStackedKey: false,
      kAudioAggregateDeviceTapAutoStartKey: true,
      kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: outputUID]],
      kAudioAggregateDeviceTapListKey: [[kAudioSubTapDriftCompensationKey: true, kAudioSubTapUIDKey: desc.uuid.uuidString]],
    ]
    var agg = UNKNOWN
    err = AudioHardwareCreateAggregateDevice(dict as CFDictionary, &agg)
    guard err == noErr else {
      log("aggregate \(err)")
      stop()
      return false
    }
    aggID = agg
    guard let format = readValue(tapID, kAudioTapPropertyFormat, AudioStreamBasicDescription()), format.mFormatID == kAudioFormatLinearPCM, (format.mFormatFlags & AudioFormatFlags(kAudioFormatFlagIsFloat)) != 0, format.mBitsPerChannel == 32 else {
      log("formato do tap inesperado")
      stop()
      return false
    }
    writer.configure(format)
    let w = writer
    err = AudioDeviceCreateIOProcIDWithBlock(&procID, aggID, queue) { _, input, _, _, _ in w.consume(input) }
    guard err == noErr, let p = procID else {
      log("ioproc \(err)")
      stop()
      return false
    }
    err = AudioDeviceStart(aggID, p)
    guard err == noErr else {
      log("start \(err)")
      stop()
      return false
    }
    return true
  }

  func stop() {
    if let p = procID {
      AudioDeviceStop(aggID, p)
      AudioDeviceDestroyIOProcID(aggID, p)
    }
    procID = nil
    if aggID != UNKNOWN { AudioHardwareDestroyAggregateDevice(aggID) }
    aggID = UNKNOWN
    if tapID != UNKNOWN { AudioHardwareDestroyProcessTap(tapID) }
    tapID = UNKNOWN
  }
}

@available(macOS 14.2, *)
func run() -> Never {
  // janela → app dono dela; tela inteira → todo o som menos o do próprio Office Impera
  var root = selfPid
  var exclude = true
  if let w = includeWindow {
    guard let p = ownerPid(ofWindow: w) else { die("janela não encontrada", 5) }
    if belongs(p, to: selfPid) { die("janela do próprio app", 4) }
    root = p
    exclude = false
  }
  let rootBundle = NSRunningApplication(processIdentifier: root)?.bundleIdentifier

  // processos de som do app (os auxiliares aparecem e somem: a lista é refeita de tempos em tempos)
  func targets() -> [AudioObjectID] {
    processObjects().filter { obj in
      guard let pid = readValue(obj, kAudioProcessPropertyPID, pid_t(0)), pid > 0 else { return false }
      if belongs(pid, to: root) { return true }
      if let rb = rootBundle, let b = readString(obj, kAudioProcessPropertyBundleID), b.hasPrefix(rb + ".") { return true }
      return false
    }.sorted()
  }

  let capture = Capture()
  var current: [AudioObjectID]?
  var currentOut: String?
  func refresh() -> Bool {
    let ids = targets()
    let out = defaultOutputUID()
    if ids == current && out == currentOut { return true }
    capture.stop()
    current = ids
    currentOut = out
    guard let o = out else { return false }
    // o app da janela ainda não tocou nada: espera ele começar
    if !exclude && ids.isEmpty { return true }
    return capture.start(processes: ids, exclude: exclude, outputUID: o)
  }

  signal(SIGPIPE, SIG_IGN)
  if !refresh() && exclude { die("não foi possível capturar o som", 6) }
  var header = [UInt8]("IMPA".utf8)
  withUnsafeBytes(of: UInt32(OUT_RATE).littleEndian) { header.append(contentsOf: $0) }
  header.withUnsafeBytes { writeAll($0) }

  let timer = Timer(timeInterval: 1.5, repeats: true) { _ in _ = refresh() }
  RunLoop.main.add(timer, forMode: .common)

  // entrada padrão fechada = o app parou de compartilhar (ou foi fechado)
  Thread.detachNewThread {
    var buf = [UInt8](repeating: 0, count: 64)
    while read(0, &buf, buf.count) > 0 {}
    DispatchQueue.main.async {
      capture.stop()
      exit(0)
    }
  }
  signal(SIGTERM, SIG_IGN)
  let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
  term.setEventHandler {
    capture.stop()
    exit(0)
  }
  term.resume()
  withExtendedLifetime(term) { RunLoop.main.run() }
  exit(0)
}

if #available(macOS 14.2, *) {
  run()
} else {
  die("precisa do macOS 14.2 ou mais novo", 3)
}
