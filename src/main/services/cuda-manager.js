/**
 * cuda-manager.js
 *
 * NVIDIA CUDA/cuDNN 런타임 DLL 팩 관리 서비스:
 * - 상태 감지 (시스템/AppData 내 cublas64_12.dll 존재 여부 및 GPU 감지)
 * - 온디맨드 다운로드 및 자동 압축 해제
 * - 삭제 및 재설치 기능 지원
 */

const path = require("node:path");
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const os = require("node:os");
const { app } = require("electron");
const { execFile } = require("node:child_process");
const {
  formatBytes,
  getDirectorySize,
  downloadFileWithRedirects,
  isCancelledError
} = require("../helpers/download-helper");
const { terminateChildProcess } = require("./transcription-worker");

// 공식 릴리즈 최신(latest) Assets 또는 환경변수 오버라이드 URL
const GITHUB_REPO = "chaanheeLEE/AutoLyricsMusicPlayer";
const CUDA_PACK_FILENAME = "cuda-runtime-win64.zip";
const DEFAULT_CUDA_PACK_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/${CUDA_PACK_FILENAME}`;
const CUDA_PACK_URL = process.env.CUDA_PACK_URL || DEFAULT_CUDA_PACK_URL;
const DEFAULT_SHA256SUMS_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/SHA256SUMS.txt`;

function parseSha256Sums(content, filename) {
  if (typeof content !== "string" || typeof filename !== "string" || !filename.trim()) {
    return null;
  }
  const targetName = filename.trim();
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    const match = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const entryName = match[2].trim();
    if (entryName === targetName) {
      return match[1].toLowerCase();
    }
  }
  return null;
}

const SAFE_DLL_EXTRACT_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.IO.Compression.FileSystem",
  "$zipPath = $env:ALP_ZIP_PATH",
  "$destFull = [System.IO.Path]::GetFullPath($env:ALP_DEST_DIR)",
  "if (-not $destFull.EndsWith([System.IO.Path]::DirectorySeparatorChar)) { $destFull += [System.IO.Path]::DirectorySeparatorChar }",
  "$zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)",
  "try {",
  "  foreach ($entry in $zip.Entries) {",
  "    if ([string]::IsNullOrEmpty($entry.Name)) { continue }",
  "    if (-not $entry.Name.EndsWith('.dll', [System.StringComparison]::OrdinalIgnoreCase)) { throw \"Disallowed archive entry: $($entry.FullName)\" }",
  "    $outPath = [System.IO.Path]::GetFullPath((Join-Path $destFull $entry.FullName))",
  "    if (-not $outPath.StartsWith($destFull, [System.StringComparison]::OrdinalIgnoreCase)) { throw \"Archive entry escapes destination: $($entry.FullName)\" }",
  "    $outDir = [System.IO.Path]::GetDirectoryName($outPath)",
  "    if (-not (Test-Path -LiteralPath $outDir)) { [System.IO.Directory]::CreateDirectory($outDir) | Out-Null }",
  "    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $outPath, $true)",
  "  }",
  "} finally { $zip.Dispose() }"
].join("; ");

let activeAbortController = null;
let activeExtractProc = null;
let isDownloading = false;

function getNvidiaDir() {
  const userData = app.getPath("userData");
  return path.join(userData, "bin", "nvidia");
}

/**
 * Windows 시스템에서 NVIDIA GPU 모델명 감지
 */
function detectNvidiaGpu() {
  return new Promise((resolve) => {
    if (process.platform !== "win32") {
      return resolve({ hasNvidia: false, gpuName: null });
    }

    // 1. 드라이버 핵심 라이브러리(nvcuda.dll) 존재 여부로 즉각 확인 (가장 빠르고 권한 제한 없음)
    const sysRoot = process.env.SystemRoot || "C:\\Windows";
    const nvcudaPath = path.join(sysRoot, "System32", "nvcuda.dll");
    const hasNvcuda = fsSync.existsSync(nvcudaPath);

    // 2. 모델명 조회를 위한 WMI 보조 쿼리 시도
    execFile("powershell", [
      "-NoProfile",
      "-Command",
      "(Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name) -join '; '"
    ], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      let gpuName = null;
      let hasNvidia = hasNvcuda;

      if (!err && stdout) {
        const rawNames = stdout.trim();
        if (/NVIDIA/i.test(rawNames)) {
          hasNvidia = true;
          gpuName = rawNames
            .split(";")
            .map(s => s.trim())
            .find(s => /NVIDIA/i.test(s)) || "NVIDIA Graphics Device";
        }
      }

      if (hasNvidia && !gpuName) {
        gpuName = "NVIDIA CUDA Supported GPU";
      }

      resolve({ hasNvidia, gpuName });
    });
  });
}

/**
 * CUDA DLL 팩 설치 상태 확인
 */
async function getCudaStatus() {
  const nvidiaDir = getNvidiaDir();
  const { hasNvidia, gpuName } = await detectNvidiaGpu();

  let installed = false;
  let diskBytes = 0;
  const foundDlls = [];

  // 1. AppData 내 설치 확인
  if (fsSync.existsSync(nvidiaDir)) {
    try {
      const searchDlls = async (dir) => {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            await searchDlls(fullPath);
          } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".dll")) {
            foundDlls.push(entry.name);
          }
        }
      };
      await searchDlls(nvidiaDir);
      diskBytes = await getDirectorySize(nvidiaDir);

      if (foundDlls.some(n => n.toLowerCase().includes("cublas64"))) {
        installed = true;
      }
    } catch {
      // ignore
    }
  }

  // 2. 시스템 전역 CUDA_PATH 확인 (시스템 자체에 이미 설치된 경우)
  let systemCuda = false;
  if (!installed && process.env.CUDA_PATH) {
    const sysBin = path.join(process.env.CUDA_PATH, "bin");
    if (fsSync.existsSync(sysBin)) {
      try {
        const sysFiles = fsSync.readdirSync(sysBin);
        if (sysFiles.some(f => f.toLowerCase().includes("cublas64"))) {
          systemCuda = true;
        }
      } catch {}
    }
  }

  return {
    hasNvidia,
    gpuName,
    installed: installed || systemCuda,
    isCustomInstalled: installed,
    isSystemInstalled: systemCuda,
    nvidiaDir,
    diskBytes,
    diskSizeFormatted: formatBytes(diskBytes),
    foundDlls,
    isDownloading
  };
}

/**
 * GPU 가속 팩 다운로드 및 압축 해제 실행
 */
async function downloadCudaPack(onProgress) {
  if (isDownloading) {
    throw new Error("이미 GPU 가속 팩 다운로드가 진행 중입니다.");
  }

  isDownloading = true;
  const myController = new AbortController();
  activeAbortController = myController;

  const nvidiaDir = getNvidiaDir();
  const tempZip = path.join(os.tmpdir(), `cuda_pack_${Date.now()}.zip`);
  const tempSums = path.join(os.tmpdir(), `cuda_sha256_${Date.now()}.txt`);

  try {
    await fs.mkdir(nvidiaDir, { recursive: true });

    let expectedSha256 = null;
    if (process.env.CUDA_PACK_SHA256 && /^[a-fA-F0-9]{64}$/.test(process.env.CUDA_PACK_SHA256.trim())) {
      expectedSha256 = process.env.CUDA_PACK_SHA256.trim().toLowerCase();
    } else if (CUDA_PACK_URL === DEFAULT_CUDA_PACK_URL) {
      await downloadFileWithRedirects(DEFAULT_SHA256SUMS_URL, tempSums, {
        signal: myController.signal
      });
      const sumsText = await fs.readFile(tempSums, "utf8");
      expectedSha256 = parseSha256Sums(sumsText, CUDA_PACK_FILENAME);
      if (!expectedSha256) {
        throw new Error("릴리즈 SHA256SUMS.txt에서 GPU 가속 팩 해시를 찾을 수 없습니다.");
      }
    }

    onProgress({
      stage: "starting",
      percent: 0,
      message: "GPU 가속 팩 다운로드 연결 중..."
    });

    await downloadFileWithRedirects(CUDA_PACK_URL, tempZip, {
      onProgress,
      formatProgressMessage: ({ downloadedBytes, totalBytes }) =>
        `GPU 가속 팩 다운로드 중: ${formatBytes(downloadedBytes)} / ${formatBytes(totalBytes)}`,
      signal: myController.signal,
      expectedSha256
    });

    if (myController.signal.aborted) {
      const cancelErr = new Error("cancelled");
      cancelErr.cancelled = true;
      throw cancelErr;
    }

    onProgress({
      stage: "extracting",
      percent: 0.95,
      message: "GPU 가속 팩 압축 해제 및 설치 중..."
    });

    // 경로 문자열 보간 없이 환경변수 전달 + Zip-Slip / .dll 화이트리스트 검증 해제
    await new Promise((resolve, reject) => {
      const proc = execFile(
        "powershell",
        ["-NoProfile", "-Command", SAFE_DLL_EXTRACT_SCRIPT],
        {
          timeout: 120000,
          windowsHide: true,
          env: {
            ...process.env,
            ALP_ZIP_PATH: tempZip,
            ALP_DEST_DIR: nvidiaDir
          }
        },
        (err) => {
          if (activeExtractProc === proc) {
            activeExtractProc = null;
          }
          if (myController.signal.aborted) {
            const cancelErr = new Error("cancelled");
            cancelErr.cancelled = true;
            return reject(cancelErr);
          }
          if (err) return reject(new Error(`압축 해제 실패: ${err.message}`));
          resolve();
        }
      );
      activeExtractProc = proc;
    });

    const status = await getCudaStatus();
    onProgress({
      stage: "done",
      percent: 1.0,
      message: "GPU 가속 팩 설치 완료!",
      status
    });

    return { ok: true, status };
  } catch (err) {
    if (isCancelledError(err, myController.signal)) {
      onProgress({ stage: "cancelled", message: "다운로드가 취소되었습니다." });
      return { ok: false, error: "cancelled" };
    }
    throw err;
  } finally {
    try { await fs.unlink(tempZip); } catch {}
    try { await fs.unlink(tempSums); } catch {}
    if (activeAbortController === myController) {
      isDownloading = false;
      activeAbortController = null;
    }
  }
}

/**
 * 다운로드 취소
 */
function cancelCudaDownload() {
  if (activeAbortController) {
    activeAbortController.abort();
    if (activeExtractProc) {
      terminateChildProcess(activeExtractProc);
      activeExtractProc = null;
    }
    return { ok: true };
  }
  return { ok: false, message: "진행 중인 다운로드가 없습니다." };
}

/**
 * GPU 가속 팩 삭제
 */
async function deleteCudaPack() {
  const nvidiaDir = getNvidiaDir();
  try {
    if (fsSync.existsSync(nvidiaDir)) {
      await fs.rm(nvidiaDir, { recursive: true, force: true });
    }
    const status = await getCudaStatus();
    return { ok: true, status };
  } catch (err) {
    console.error("Failed to delete CUDA pack:", err);
    return { ok: false, error: err.message };
  }
}

module.exports = {
  parseSha256Sums,
  getCudaStatus,
  downloadCudaPack,
  cancelCudaDownload,
  deleteCudaPack
};
