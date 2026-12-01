// SPDX-License-Identifier: AGPL-3.0-only
// Som do compartilhamento de tela no Windows (WASAPI "process loopback", Windows 10 2004 ou mais novo).
//
//   imp-audio.exe --self-pid <pid do app> [--include-window <HWND>]
//
// Com --include-window: captura só o som do programa dono da janela (e dos processos filhos dele, como
// as abas do Chrome). Sem ele (tela inteira): captura todo o som do PC, menos o do próprio Office
// Impera (a call não volta para quem está falando).
//
// Saída padrão: cabeçalho "IMPA" + taxa (uint32 LE) e depois PCM 16 bits, estéreo, 48 kHz.
// Termina quando a entrada padrão fecha (o app parou de compartilhar ou foi fechado).
// Códigos de saída: 2 argumentos, 3 Windows sem suporte, 4 janela do próprio app, 5 janela não
// encontrada, 6 falha ao iniciar a captura.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <mmdeviceapi.h>
#include <wrl/client.h>
#include <wrl/implements.h>

#include <cstdint>
#include <cstdlib>
#include <cwchar>
#include <vector>

#pragma comment(lib, "mmdevapi.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "user32.lib")

using Microsoft::WRL::ClassicCom;
using Microsoft::WRL::ComPtr;
using Microsoft::WRL::FtmBase;
using Microsoft::WRL::Make;
using Microsoft::WRL::RuntimeClass;
using Microsoft::WRL::RuntimeClassFlags;

static const DWORD RATE = 48000;
static HANDLE gStop = nullptr;

class ActivationHandler : public RuntimeClass<RuntimeClassFlags<ClassicCom>, FtmBase, IActivateAudioInterfaceCompletionHandler> {
 public:
  HANDLE done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  HRESULT result = E_FAIL;
  ComPtr<IAudioClient> client;

  ~ActivationHandler() { CloseHandle(done); }

  STDMETHOD(ActivateCompleted)(IActivateAudioInterfaceAsyncOperation* op) override {
    HRESULT hrActivate = E_FAIL;
    ComPtr<IUnknown> unk;
    HRESULT hr = op->GetActivateResult(&hrActivate, &unk);
    if (SUCCEEDED(hr)) hr = hrActivate;
    if (SUCCEEDED(hr) && unk) hr = unk.As(&client);
    result = hr;
    SetEvent(done);
    return S_OK;
  }
};

static DWORD WINAPI watchStdin(LPVOID) {
  char buf[64];
  DWORD n = 0;
  HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
  while (ReadFile(in, buf, sizeof buf, &n, nullptr) && n > 0) {
  }
  SetEvent(gStop);
  return 0;
}

static bool writeAll(HANDLE out, const void* data, DWORD size) {
  const char* p = static_cast<const char*>(data);
  while (size) {
    DWORD written = 0;
    if (!WriteFile(out, p, size, &written, nullptr) || written == 0) return false;
    p += written;
    size -= written;
  }
  return true;
}

struct ChildSearch {
  DWORD host;
  DWORD found;
};

static BOOL CALLBACK findChildProcess(HWND child, LPARAM param) {
  auto* s = reinterpret_cast<ChildSearch*>(param);
  DWORD pid = 0;
  GetWindowThreadProcessId(child, &pid);
  if (pid && pid != s->host) {
    s->found = pid;
    return FALSE;
  }
  return TRUE;
}

/** Processo dono da janela. Apps da Microsoft Store ficam dentro do ApplicationFrameHost: pega o app de dentro. */
static DWORD windowProcess(HWND hwnd) {
  DWORD pid = 0;
  GetWindowThreadProcessId(hwnd, &pid);
  if (!pid) return 0;
  HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (proc) {
    wchar_t path[MAX_PATH];
    DWORD len = MAX_PATH;
    if (QueryFullProcessImageNameW(proc, 0, path, &len)) {
      const wchar_t* base = wcsrchr(path, L'\\');
      base = base ? base + 1 : path;
      if (_wcsicmp(base, L"ApplicationFrameHost.exe") == 0) {
        ChildSearch s{pid, 0};
        EnumChildWindows(hwnd, findChildProcess, reinterpret_cast<LPARAM>(&s));
        if (s.found) pid = s.found;
      }
    }
    CloseHandle(proc);
  }
  return pid;
}

int wmain(int argc, wchar_t** argv) {
  DWORD self = 0;
  HWND window = nullptr;
  for (int i = 1; i + 1 < argc; i++) {
    if (wcscmp(argv[i], L"--self-pid") == 0) self = wcstoul(argv[++i], nullptr, 10);
    else if (wcscmp(argv[i], L"--include-window") == 0) window = reinterpret_cast<HWND>(static_cast<uintptr_t>(_wcstoui64(argv[++i], nullptr, 10)));
  }
  if (!self) return 2;

  // janela → programa dono dela (com os filhos); tela inteira → tudo, menos o próprio Office Impera (com os filhos)
  DWORD target = self;
  PROCESS_LOOPBACK_MODE mode = PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE;
  if (window) {
    if (!IsWindow(window)) return 5;
    target = windowProcess(window);
    if (!target) return 5;
    if (target == self) return 4;
    mode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
  }

  if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) return 6;

  AUDIOCLIENT_ACTIVATION_PARAMS params = {};
  params.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
  params.ProcessLoopbackParams.TargetProcessId = target;
  params.ProcessLoopbackParams.ProcessLoopbackMode = mode;
  PROPVARIANT prop = {};
  prop.vt = VT_BLOB;
  prop.blob.cbSize = sizeof(params);
  prop.blob.pBlobData = reinterpret_cast<BYTE*>(&params);

  ComPtr<ActivationHandler> handler = Make<ActivationHandler>();
  ComPtr<IActivateAudioInterfaceAsyncOperation> op;
  HRESULT hr = ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, __uuidof(IAudioClient), &prop, handler.Get(), &op);
  if (FAILED(hr) || WaitForSingleObject(handler->done, 5000) != WAIT_OBJECT_0 || FAILED(handler->result) || !handler->client) return 3;
  ComPtr<IAudioClient> client = handler->client;

  WAVEFORMATEX format = {};
  format.wFormatTag = WAVE_FORMAT_PCM;
  format.nChannels = 2;
  format.nSamplesPerSec = RATE;
  format.wBitsPerSample = 16;
  format.nBlockAlign = 4;
  format.nAvgBytesPerSec = RATE * 4;
  hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 200000, 0, &format, nullptr);
  if (FAILED(hr)) return 6;
  HANDLE ready = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  ComPtr<IAudioCaptureClient> capture;
  if (!ready || FAILED(client->SetEventHandle(ready)) || FAILED(client->GetService(IID_PPV_ARGS(&capture))) || FAILED(client->Start())) return 6;

  HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
  const unsigned char header[8] = {'I', 'M', 'P', 'A', static_cast<unsigned char>(RATE & 0xff), static_cast<unsigned char>((RATE >> 8) & 0xff), static_cast<unsigned char>((RATE >> 16) & 0xff), static_cast<unsigned char>((RATE >> 24) & 0xff)};
  if (!writeAll(out, header, sizeof header)) return 0;

  gStop = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  HANDLE watcher = CreateThread(nullptr, 0, watchStdin, nullptr, 0, nullptr);
  if (watcher) CloseHandle(watcher);

  // sem nada tocando, o Windows não entrega pacotes: o app completa com silêncio do lado dele
  HANDLE waits[2] = {gStop, ready};
  std::vector<char> silence;
  bool running = true;
  while (running) {
    DWORD w = WaitForMultipleObjects(2, waits, FALSE, 2000);
    if (w == WAIT_OBJECT_0 || w == WAIT_FAILED) break;
    UINT32 packet = 0;
    while (running && SUCCEEDED(capture->GetNextPacketSize(&packet)) && packet > 0) {
      BYTE* data = nullptr;
      UINT32 frames = 0;
      DWORD flags = 0;
      if (FAILED(capture->GetBuffer(&data, &frames, &flags, nullptr, nullptr))) {
        running = false;
        break;
      }
      const DWORD bytes = frames * 4;
      bool ok;
      if (flags & AUDCLNT_BUFFERFLAGS_SILENT) {
        silence.assign(bytes, 0);
        ok = writeAll(out, silence.data(), bytes);
      } else {
        ok = writeAll(out, data, bytes);
      }
      capture->ReleaseBuffer(frames);
      if (!ok) running = false;
    }
  }
  client->Stop();
  CoUninitialize();
  return 0;
}
