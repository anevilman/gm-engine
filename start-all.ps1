# Restart gm-engine and sd-server together, in the background (no console windows).
# If either is already running, it is stopped and started again.
# Does not touch LM Studio (port 1234).

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

$gmExe = Join-Path $root 'dist\gm-engine.exe'
$gmPort = 7777
$gmOut = Join-Path $root 'gm-engine.out.log'
$gmErr = Join-Path $root 'gm-engine.err.log'

$sdDir = Join-Path $root 'sdcpp'
$sdExe = Join-Path $sdDir 'sd-server.exe'
$sdPort = 8188
$sdOut = Join-Path $sdDir 'sd-server.out.log'
$sdErr = Join-Path $sdDir 'sd-server.err.log'

if (-not ('HiddenProc' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class HiddenProc {
    [StructLayout(LayoutKind.Sequential)]
    public struct SECURITY_ATTRIBUTES {
        public int nLength;
        public IntPtr lpSecurityDescriptor;
        public int bInheritHandle;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateFile(
        string lpFileName,
        uint dwDesiredAccess,
        uint dwShareMode,
        ref SECURITY_ATTRIBUTES lpSecurityAttributes,
        uint dwCreationDisposition,
        uint dwFlagsAndAttributes,
        IntPtr hTemplateFile);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(
        string lpApplicationName,
        StringBuilder lpCommandLine,
        IntPtr lpProcessAttributes,
        IntPtr lpThreadAttributes,
        bool bInheritHandles,
        uint dwCreationFlags,
        IntPtr lpEnvironment,
        string lpCurrentDirectory,
        ref STARTUPINFO lpStartupInfo,
        out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    const uint GENERIC_WRITE = 0x40000000;
    const uint FILE_SHARE_READ = 0x00000001;
    const uint FILE_SHARE_WRITE = 0x00000002;
    const uint CREATE_ALWAYS = 2;
    const uint FILE_ATTRIBUTE_NORMAL = 0x80;
    const uint CREATE_NO_WINDOW = 0x08000000;
    const int STARTF_USESTDHANDLES = 0x00000100;
    const int STARTF_USESHOWWINDOW = 0x00000001;
    const short SW_HIDE = 0;

    static IntPtr OpenLog(string path) {
        SECURITY_ATTRIBUTES sa = new SECURITY_ATTRIBUTES();
        sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES));
        sa.bInheritHandle = 1;
        IntPtr h = CreateFile(path, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, ref sa, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
        if (h == new IntPtr(-1)) {
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "Could not open log " + path);
        }
        return h;
    }

    public static int Start(string exe, string arguments, string workingDirectory, string stdoutPath, string stderrPath) {
        IntPtr stdout = OpenLog(stdoutPath);
        IntPtr stderr = OpenLog(stderrPath);
        try {
            STARTUPINFO si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
            si.wShowWindow = SW_HIDE;
            si.hStdInput = IntPtr.Zero;
            si.hStdOutput = stdout;
            si.hStdError = stderr;

            PROCESS_INFORMATION pi;
            string cmd = "\"" + exe + "\" " + arguments;
            StringBuilder sb = new StringBuilder(cmd);
            bool ok = CreateProcess(
                exe,
                sb,
                IntPtr.Zero,
                IntPtr.Zero,
                true,
                CREATE_NO_WINDOW,
                IntPtr.Zero,
                workingDirectory,
                ref si,
                out pi);
            if (!ok) {
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "Could not start " + exe);
            }
            int pid = pi.dwProcessId;
            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
            return pid;
        } finally {
            CloseHandle(stdout);
            CloseHandle(stderr);
        }
    }
}
'@
}

function Get-ListenPids([int]$Port) {
    @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique)
}

function Get-ProcessPath([int]$ProcessId) {
    $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if ($proc -and $proc.Path) { return $proc.Path }
    $cim = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcessId" -ErrorAction SilentlyContinue
    if ($cim) { return $cim.ExecutablePath }
    return $null
}

function Stop-OurProcesses([string]$Label, [string]$ExePath, [int]$Port) {
    $exeName = [System.IO.Path]::GetFileNameWithoutExtension($ExePath)
    $ids = New-Object System.Collections.Generic.List[int]

    foreach ($listenPid in (Get-ListenPids $Port)) {
        $path = Get-ProcessPath $listenPid
        if ($path -and ($path -ieq $ExePath)) {
            if (-not $ids.Contains([int]$listenPid)) { $ids.Add([int]$listenPid) }
        } else {
            $shown = if ($path) { $path } else { 'unknown process' }
            throw "$Label : port $Port is held by $shown (pid $listenPid), which is not $ExePath. Left it running."
        }
    }

    Get-Process -Name $exeName -ErrorAction SilentlyContinue | ForEach-Object {
        if ($_.Path -and ($_.Path -ieq $ExePath) -and -not $ids.Contains([int]$_.Id)) {
            $ids.Add([int]$_.Id)
        }
    }

    if ($ids.Count -eq 0) {
        Write-Host "$Label was not running."
        return
    }

    foreach ($id in $ids) {
        Write-Host "$Label is running (pid $id). Stopping it."
        Stop-Process -Id $id -Force
    }

    $deadline = (Get-Date).AddSeconds(20)
    while ((Get-Date) -lt $deadline) {
        $still = @($ids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
        $listening = @(Get-ListenPids $Port)
        if ($still.Count -eq 0 -and $listening.Count -eq 0) { return }
        Start-Sleep -Milliseconds 300
    }
    throw "$Label did not exit, and port $Port is still in use."
}

function Wait-Listening([string]$Label, [int]$Port, [int]$TimeoutSec) {
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (@(Get-ListenPids $Port).Count -gt 0) {
            Write-Host "$Label is up in the background on http://127.0.0.1:$Port/"
            return $true
        }
        Start-Sleep -Milliseconds 400
    }
    Write-Host "$Label did not start listening on port $Port within $TimeoutSec seconds."
    return $false
}

if (-not (Test-Path -LiteralPath $gmExe)) { throw "gm-engine.exe not found: $gmExe" }
if (-not (Test-Path -LiteralPath $sdExe)) { throw "sd-server.exe not found: $sdExe" }

$models = @(
    (Join-Path $sdDir 'models\diffusion_models\z_image_turbo-Q4_K.gguf'),
    (Join-Path $sdDir 'models\text_encoders\Qwen3-4B-Instruct-2507-Q4_K_M.gguf'),
    (Join-Path $sdDir 'models\vae\ae.safetensors')
)
foreach ($model in $models) {
    if (-not (Test-Path -LiteralPath $model)) { throw "sd-server model file not found: $model" }
}

Stop-OurProcesses 'gm-engine' $gmExe $gmPort
Stop-OurProcesses 'sd-server' $sdExe $sdPort

Write-Host 'Starting gm-engine and sd-server in the background.'

$gmPid = [HiddenProc]::Start($gmExe, '--no-browser --port 7777', $root, $gmOut, $gmErr)
$sdPid = [HiddenProc]::Start(
    $sdExe,
    '--listen-ip 127.0.0.1 --listen-port 8188 --model-dir .\models --diffusion-model .\models\diffusion_models\z_image_turbo-Q4_K.gguf --llm .\models\text_encoders\Qwen3-4B-Instruct-2507-Q4_K_M.gguf --vae .\models\vae\ae.safetensors',
    $sdDir,
    $sdOut,
    $sdErr)

Write-Host "gm-engine started (pid $gmPid)."
Write-Host "sd-server started (pid $sdPid)."

$gmOk = Wait-Listening 'gm-engine' $gmPort 30
$sdOk = Wait-Listening 'sd-server' $sdPort 60

if (-not ($gmOk -and $sdOk)) { exit 1 }
exit 0
