#requires -Version 5.1
<#
  P0 - Spike CfAPI / Merlin Driver
  Valida, sem MSVC e sem MSIX:
    1. CfRegisterSyncRoot funciona desempacotado neste Windows?
    2. CfCreatePlaceholders cria placeholders com tamanho logico correto?
    3. FETCH_DATA hidrata por faixa (PARTIAL), inclusive seek aleatorio?
    4. CfDehydratePlaceholder devolve o arquivo a ~0 bytes alocados?

  Uso:
    powershell -ExecutionPolicy Bypass -File scripts\spike-cfapi.ps1 -Action all
    powershell -ExecutionPolicy Bypass -File scripts\spike-cfapi.ps1 -Action status
    powershell -ExecutionPolicy Bypass -File scripts\spike-cfapi.ps1 -Action cleanup
#>
param(
  [ValidateSet('all', 'range', 'status', 'cleanup')]
  [string]$Action = 'all',
  [string]$Root  = (Join-Path $env:USERPROFILE 'MerlinDriver-Spike'),
  [string]$Cloud = (Join-Path $env:TEMP 'merlin-spike-cloud'),
  [int]$ThrottleMs = 0,
  [int]$HoldMs = 2000,
  [int]$Policy = 0,
  [int]$Modifier = 0,
  [string]$Target = 'big.bin'
)

$ErrorActionPreference = 'Stop'

$src = @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class MerlinCfSpike
{
    // ---------- structs (layout conforme cfapi.h, x64) ----------
    [StructLayout(LayoutKind.Sequential)]
    public struct CF_CONNECTION_KEY { public long Internal; }

    [StructLayout(LayoutKind.Sequential)]
    public struct CF_PLATFORM_INFO { public uint BuildNumber; public uint RevisionNumber; public uint IntegrationNumber; }

    [StructLayout(LayoutKind.Sequential)]
    public struct CF_HYDRATION_POLICY { public ushort Primary; public ushort Modifier; }

    [StructLayout(LayoutKind.Sequential)]
    public struct CF_POPULATION_POLICY { public ushort Primary; public ushort Modifier; }

    [StructLayout(LayoutKind.Sequential)]
    public struct CF_SYNC_POLICIES
    {
        public uint StructSize;
        public CF_HYDRATION_POLICY Hydration;
        public CF_POPULATION_POLICY Population;
        public int InSync;
        public int HardLink;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct CF_SYNC_REGISTRATION
    {
        public uint StructSize;
        public IntPtr ProviderName;
        public IntPtr ProviderVersion;
        public IntPtr SyncRootIdentity;
        public uint SyncRootIdentityLength;
        public IntPtr FileIdentity;
        public uint FileIdentityLength;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct FILE_BASIC_INFO
    {
        public long CreationTime;
        public long LastAccessTime;
        public long LastWriteTime;
        public long ChangeTime;
        public uint FileAttributes;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct CF_FS_METADATA
    {
        public FILE_BASIC_INFO BasicInfo;
        public long FileSize;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct CF_PLACEHOLDER_CREATE_INFO
    {
        public IntPtr RelativeFileName;
        public CF_FS_METADATA FsMetadata;
        public IntPtr FileIdentity;
        public uint FileIdentityLength;
        public uint Flags;
        public int Result;
        public long CreateUsn;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct CF_CALLBACK_REGISTRATION
    {
        public int Type;
        public IntPtr Callback;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct CF_PROCESS_INFO
    {
        public uint StructSize;
        public uint ProcessId;
        public IntPtr ImagePath;
        public IntPtr PackageName;
        public IntPtr ApplicationId;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct CF_CALLBACK_INFO
    {
        public uint StructSize;
        public CF_CONNECTION_KEY ConnectionKey;
        public IntPtr CallbackContext;
        public IntPtr VolumeGuidName;
        public IntPtr VolumeDosName;
        public uint VolumeSerialNumber;
        public long SyncRootFileId;
        public IntPtr SyncRootIdentity;
        public uint SyncRootIdentityLength;
        public long FileId;
        public long FileSize;
        public IntPtr FileIdentity;
        public uint FileIdentityLength;
        public IntPtr NormalizedPath;
        public long TransferKey;
        public byte PriorityHint;
        public IntPtr CorrelationVector;
        public IntPtr ProcessInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct CF_CALLBACK_PARAMETERS
    {
        [FieldOffset(0)]  public uint ParamSize;
        [FieldOffset(8)]  public uint FetchDataFlags;
        [FieldOffset(16)] public long RequiredFileOffset;
        [FieldOffset(24)] public long RequiredLength;
        [FieldOffset(32)] public long OptionalFileOffset;
        [FieldOffset(40)] public long OptionalLength;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct CF_OPERATION_INFO
    {
        public uint StructSize;
        public int Type;
        public CF_CONNECTION_KEY ConnectionKey;
        public long TransferKey;
        public IntPtr CorrelationVector;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct CF_OPERATION_PARAMETERS
    {
        [FieldOffset(0)]  public uint ParamSize;
        [FieldOffset(8)]  public uint Flags;
        [FieldOffset(12)] public int CompletionStatus;
        [FieldOffset(16)] public IntPtr Buffer;
        [FieldOffset(24)] public long Offset;
        [FieldOffset(32)] public long Length;
    }

    // ---------- p/invoke ----------
    [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern int CfRegisterSyncRoot(string path, ref CF_SYNC_REGISTRATION reg, ref CF_SYNC_POLICIES pol, uint flags);

    [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern int CfUnregisterSyncRoot(string path);

    [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern int CfConnectSyncRoot(string path, IntPtr table, IntPtr context, uint flags, out CF_CONNECTION_KEY key);

    [DllImport("cldapi.dll", ExactSpelling = true)]
    public static extern int CfDisconnectSyncRoot(CF_CONNECTION_KEY key);

    [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern int CfCreatePlaceholders(string baseDir, [In, Out] CF_PLACEHOLDER_CREATE_INFO[] arr, uint count, uint flags, out uint processed);

    [DllImport("cldapi.dll", ExactSpelling = true)]
    public static extern int CfExecute(ref CF_OPERATION_INFO info, ref CF_OPERATION_PARAMETERS parms);

    [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern int CfOpenFileWithOplock(string path, uint flags, out IntPtr handle);

    [DllImport("cldapi.dll", ExactSpelling = true)]
    public static extern void CfCloseHandle(IntPtr handle);

    [DllImport("cldapi.dll", ExactSpelling = true)]
    public static extern int CfGetPlaceholderInfo(IntPtr handle, int cls, IntPtr buffer, uint length, out uint returned);

    [DllImport("cldapi.dll", ExactSpelling = true)]
    public static extern int CfDehydratePlaceholder(IntPtr handle, long offset, long length, uint flags, IntPtr overlapped);

    [DllImport("cldapi.dll", ExactSpelling = true)]
    public static extern int CfGetPlatformInfo(out CF_PLATFORM_INFO info);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    public static extern uint GetCompressedFileSizeW(string file, out uint high);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sec, uint disp, uint flags, IntPtr tmpl);

    [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern int CfGetSyncRootInfoByPath(string path, int cls, IntPtr buffer, uint length, out uint returned);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool ReadFile(IntPtr handle, byte[] buffer, uint count, out uint read, IntPtr overlapped);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool SetFilePointerEx(IntPtr handle, long distance, out long newPos, uint method);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr handle);

    // ---------- estado ----------
    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    public delegate void CfCallback(IntPtr info, IntPtr parms);

    public static string CloudRoot;
    public static string RootPath;
    public static CF_CONNECTION_KEY Key;
    public static bool Connected;
    public static int ThrottleMs = 0;
    public static int PolicyPrimary = 0;   // 0 PARTIAL, 1 PROGRESSIVE, 2 FULL
    public static int PolicyModifier = 0;  // 0 NONE, 2 STREAMING_ALLOWED
    public static long DeliverLimit = 0;   // 0 = entrega tudo; >0 = para depois de N bytes
    public static readonly List<string> Journal = new List<string>();
    static CfCallback _fetch, _cancel;
    static GCHandle _table;
    static long _fetchCalls, _fetchBytes;
    static volatile bool _cancelled;

    public static void Note(string s)
    {
        Journal.Add(s);
        Console.WriteLine("[cf] " + s);
    }

    public static long Alloc(string path)
    {
        uint hi;
        uint lo = GetCompressedFileSizeW(path, out hi);
        if (lo == 0xFFFFFFFF) return -1;
        return ((long)hi << 32) | lo;
    }

    public static int Platform()
    {
        CF_PLATFORM_INFO p;
        int hr = CfGetPlatformInfo(out p);
        Note(string.Format("platform hr=0x{0:X8} build={1} rev={2} integration=0x{3:X}", hr, p.BuildNumber, p.RevisionNumber, p.IntegrationNumber));
        return hr;
    }

    public static int Register(string root)
    {
        RootPath = root;
        CfUnregisterSyncRoot(root); // limpa registro anterior; falha e ignorada

        var reg = new CF_SYNC_REGISTRATION();
        reg.StructSize = (uint)Marshal.SizeOf(typeof(CF_SYNC_REGISTRATION));
        reg.ProviderName = Marshal.StringToHGlobalUni("Merlin Driver");
        reg.ProviderVersion = Marshal.StringToHGlobalUni("0.0.1");

        var pol = new CF_SYNC_POLICIES();
        pol.StructSize = (uint)Marshal.SizeOf(typeof(CF_SYNC_POLICIES));
        pol.Hydration.Primary = (ushort)PolicyPrimary;
        pol.Hydration.Modifier = (ushort)PolicyModifier;
        pol.Population.Primary = 3;  // CF_POPULATION_POLICY_ALWAYS_FULL
        pol.Population.Modifier = 0;
        pol.InSync = 0x00000100;     // TRACK_FILE_LAST_WRITE_TIME
        pol.HardLink = 0;

        int hr = CfRegisterSyncRoot(root, ref reg, ref pol, 4 /* MARK_IN_SYNC_ON_ROOT */);
        Note(string.Format("register hr=0x{0:X8}", hr));
        Marshal.FreeHGlobal(reg.ProviderName);
        Marshal.FreeHGlobal(reg.ProviderVersion);
        return hr;
    }

    public static int Connect()
    {
        _fetch = new CfCallback(OnFetch);
        _cancel = new CfCallback(OnCancel);

        var table = new CF_CALLBACK_REGISTRATION[3];
        table[0].Type = 0; // FETCH_DATA
        table[0].Callback = Marshal.GetFunctionPointerForDelegate(_fetch);
        table[1].Type = 2; // CANCEL_FETCH_DATA
        table[1].Callback = Marshal.GetFunctionPointerForDelegate(_cancel);
        table[2].Type = -1; // NONE terminator
        table[2].Callback = IntPtr.Zero;

        _table = GCHandle.Alloc(table, GCHandleType.Pinned);
        int hr = CfConnectSyncRoot(RootPath, _table.AddrOfPinnedObject(), IntPtr.Zero, 6 /* PROCESS_INFO | FULL_FILE_PATH */, out Key);
        Connected = hr == 0;
        Note(string.Format("connect hr=0x{0:X8}", hr));
        return hr;
    }

    public static int Create(string[] rels, long[] sizes)
    {
        int n = rels.Length;
        var arr = new CF_PLACEHOLDER_CREATE_INFO[n];
        var names = new IntPtr[n];
        var ids = new IntPtr[n];
        long now = DateTime.UtcNow.ToFileTimeUtc();

        for (int i = 0; i < n; i++)
        {
            names[i] = Marshal.StringToHGlobalUni(rels[i]);
            byte[] id = Encoding.Unicode.GetBytes(rels[i]);
            ids[i] = Marshal.AllocHGlobal(id.Length);
            Marshal.Copy(id, 0, ids[i], id.Length);

            arr[i].RelativeFileName = names[i];
            arr[i].FsMetadata.BasicInfo.CreationTime = now;
            arr[i].FsMetadata.BasicInfo.LastAccessTime = now;
            arr[i].FsMetadata.BasicInfo.LastWriteTime = now;
            arr[i].FsMetadata.BasicInfo.ChangeTime = now;
            arr[i].FsMetadata.BasicInfo.FileAttributes = 0x80; // NORMAL
            arr[i].FsMetadata.FileSize = sizes[i];
            arr[i].FileIdentity = ids[i];
            arr[i].FileIdentityLength = (uint)id.Length;
            arr[i].Flags = 2; // MARK_IN_SYNC
        }

        uint processed;
        int hr = CfCreatePlaceholders(RootPath, arr, (uint)n, 0, out processed);
        Note(string.Format("create hr=0x{0:X8} processed={1}", hr, processed));

        for (int i = 0; i < n; i++)
        {
            if (arr[i].Result != 0)
                Note(string.Format("  item {0} result=0x{1:X8}", rels[i], arr[i].Result));
            Marshal.FreeHGlobal(names[i]);
            Marshal.FreeHGlobal(ids[i]);
        }
        return hr;
    }

    static void OnCancel(IntPtr ip, IntPtr pp)
    {
        // Cancel.Flags @8, Cancel.FetchData.FileOffset @16, Cancel.FetchData.Length @24
        long o = Marshal.ReadInt64(pp, 16);
        long l = Marshal.ReadInt64(pp, 24);
        _cancelled = true;
        Note(string.Format("CANCEL_FETCH_DATA off={0} len={1}", o, l));
    }

    static void OnFetch(IntPtr ip, IntPtr pp)
    {
        string rel;
        long off, len;
        CF_CONNECTION_KEY key;
        long transferKey;
        try
        {
            var info = (CF_CALLBACK_INFO)Marshal.PtrToStructure(ip, typeof(CF_CALLBACK_INFO));
            var p = (CF_CALLBACK_PARAMETERS)Marshal.PtrToStructure(pp, typeof(CF_CALLBACK_PARAMETERS));

            byte[] idBytes = new byte[info.FileIdentityLength];
            Marshal.Copy(info.FileIdentity, idBytes, 0, idBytes.Length);
            rel = Encoding.Unicode.GetString(idBytes);
            off = p.RequiredFileOffset;
            len = p.RequiredLength;
            key = info.ConnectionKey;
            transferKey = info.TransferKey;

            string proc = "?";
            if (info.ProcessInfo != IntPtr.Zero)
            {
                var pi = (CF_PROCESS_INFO)Marshal.PtrToStructure(info.ProcessInfo, typeof(CF_PROCESS_INFO));
                string img = pi.ImagePath == IntPtr.Zero ? "?" : Marshal.PtrToStringUni(pi.ImagePath);
                proc = string.Format("{0}({1})", img, pi.ProcessId);
            }

            Interlocked.Increment(ref _fetchCalls);
            _cancelled = false;
            Note(string.Format("FETCH {0} req=[{1},{2}) opt=[{3},{4}) by {5}", rel, off, off + len, p.OptionalFileOffset, p.OptionalFileOffset + p.OptionalLength, proc));
            Note("FETCH callback retorna imediatamente; worker async entrega os dados");
        }
        catch (Exception ex)
        {
            Note("FETCH parse error: " + ex.Message);
            return;
        }

        ThreadPool.QueueUserWorkItem(delegate(object state)
        {
            FetchWorker(key, transferKey, rel, off, len);
        });
    }

    static void FetchWorker(CF_CONNECTION_KEY key, long transferKey, string rel, long off, long len)
    {
        try
        {
            string src = Path.Combine(CloudRoot, rel);
            byte[] buf = new byte[(int)Math.Min(len, 1048576L)];
            long done = 0;

            using (var fs = new FileStream(src, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                fs.Seek(off, SeekOrigin.Begin);
                while (done < len)
                {
                    if (_cancelled) { Note(string.Format("FETCH abortado por cancel em {0} bytes", done)); break; }
                    int want = (int)Math.Min(1048576L, len - done);
                    int got = fs.Read(buf, 0, want);
                    if (got <= 0) break;
                    int hr = Transfer(key, transferKey, buf, off + done, got, 0);
                    if (hr != 0) { Note(string.Format("FETCH interrompido: CfExecute hr=0x{0:X8} em {1} bytes", hr, done)); break; }
                    Interlocked.Add(ref _fetchBytes, got);
                    done += got;
                    if (ThrottleMs > 0) Thread.Sleep(ThrottleMs);
                }
            }

            Note(string.Format("FETCH fim {0} bytes (cancel={1})", done, _cancelled));
        }
        catch (Exception ex)
        {
            Note("FETCH error: " + ex.Message);
        }
    }

    static int Transfer(CF_CONNECTION_KEY key, long transferKey, byte[] data, long offset, int length, int status)
    {
        var oi = new CF_OPERATION_INFO();
        oi.StructSize = (uint)Marshal.SizeOf(typeof(CF_OPERATION_INFO));
        oi.Type = 0; // TRANSFER_DATA
        oi.ConnectionKey = key;
        oi.TransferKey = transferKey;

        var op = new CF_OPERATION_PARAMETERS();
        op.ParamSize = (uint)Marshal.SizeOf(typeof(CF_OPERATION_PARAMETERS));
        op.Flags = 0;
        op.CompletionStatus = status;
        op.Offset = offset;
        op.Length = length;

        GCHandle h = default(GCHandle);
        try
        {
            if (data != null && length > 0)
            {
                h = GCHandle.Alloc(data, GCHandleType.Pinned);
                op.Buffer = h.AddrOfPinnedObject();
            }
            else
            {
                op.Buffer = IntPtr.Zero;
            }
            int hr = CfExecute(ref oi, ref op);
            if (hr != 0)
                Note(string.Format("  CfExecute hr=0x{0:X8} off={1} len={2}", hr, offset, length));
            return hr;
        }
        finally
        {
            if (h.IsAllocated) h.Free();
        }
    }

    // Abre com WRITE_DAC|READ_ATTRIBUTES: suficiente para pin/dehydrate/info
    // e NAO pede FILE_READ_DATA, entao nao dispara hidratacao.
    static IntPtr OpenDac(string path)
    {
        IntPtr h = CreateFileW(path, 0x00040000 /* WRITE_DAC */ | 0x00000080 /* READ_ATTRIBUTES */,
                               0x7 /* share RW|DELETE */, IntPtr.Zero, 3 /* OPEN_EXISTING */,
                               0x02000000 /* BACKUP_SEMANTICS */, IntPtr.Zero);
        if (h == new IntPtr(-1))
        {
            int err = Marshal.GetLastWin32Error();
            Note(string.Format("CreateFile(WRITE_DAC) falhou err={0}", err));
            return IntPtr.Zero;
        }
        return h;
    }

    public static long OnDisk(string path)
    {
        IntPtr h = OpenDac(path);
        if (h == IntPtr.Zero) return -1;
        try
        {
            IntPtr buf = Marshal.AllocHGlobal(2048);
            try
            {
                uint returned;
                int hr = CfGetPlaceholderInfo(h, 1 /* STANDARD */, buf, 2048, out returned);
                if (hr != 0) { Note(string.Format("placeholderinfo hr=0x{0:X8}", hr)); return -1; }
                return Marshal.ReadInt64(buf, 0); // OnDiskDataSize
            }
            finally { Marshal.FreeHGlobal(buf); }
        }
        finally { CloseHandle(h); }
    }

    public static int Dehydrate(string path)
    {
        IntPtr h = OpenDac(path);
        if (h == IntPtr.Zero) return -1;
        try
        {
            int hr = CfDehydratePlaceholder(h, 0, -1 /* CF_EOF */, 0, IntPtr.Zero);
            Note(string.Format("dehydrate hr=0x{0:X8}", hr));
            return hr;
        }
        finally { CloseHandle(h); }
    }

    public static void Disconnect()
    {
        if (Connected)
        {
            int hr = CfDisconnectSyncRoot(Key);
            Note(string.Format("disconnect hr=0x{0:X8}", hr));
            Connected = false;
        }
        if (_table.IsAllocated) _table.Free();
    }

    public static string Policy()
    {
        IntPtr buf = Marshal.AllocHGlobal(4096);
        try
        {
            uint returned;
            int hr = CfGetSyncRootInfoByPath(RootPath, 1 /* STANDARD */, buf, 4096, out returned);
            if (hr != 0) return string.Format("policy hr=0x{0:X8}", hr);
            ushort hp = (ushort)Marshal.ReadInt16(buf, 8);
            ushort hm = (ushort)Marshal.ReadInt16(buf, 10);
            ushort pp = (ushort)Marshal.ReadInt16(buf, 12);
            int insync = Marshal.ReadInt32(buf, 16);
            int status = Marshal.ReadInt32(buf, 24);
            return string.Format("policy hydration={0}/{1} population={2} insync=0x{3:X8} status=0x{4:X8}", hp, hm, pp, insync, status);
        }
        finally { Marshal.FreeHGlobal(buf); }
    }

    // Leitura crua: sem SequentialScan, flags sob controle do chamador.
    public static int ReadRaw(string path, long offset, int length, uint flags)
    {
        IntPtr h = CreateFileW(path, 0x80000000 /* GENERIC_READ */, 7 /* share RW|DELETE */, IntPtr.Zero, 3, flags, IntPtr.Zero);
        if (h == new IntPtr(-1)) { Note("ReadRaw open err=" + Marshal.GetLastWin32Error()); return -1; }
        try
        {
            long np;
            SetFilePointerEx(h, offset, out np, 0);
            byte[] b = new byte[length];
            uint got;
            bool ok = ReadFile(h, b, (uint)length, out got, IntPtr.Zero);
            Note(string.Format("ReadRaw ok={0} got={1} err={2} offset={3} first={4}", ok, got, Marshal.GetLastWin32Error(), offset, got > 0 ? b[0] : (byte)255));
            return (int)got;
        }
        finally { CloseHandle(h); }
    }

    public static int Unregister()
    {
        int hr = CfUnregisterSyncRoot(RootPath);
        Note(string.Format("unregister hr=0x{0:X8}", hr));
        return hr;
    }

    public static string Stats()
    {
        return string.Format("fetch_calls={0} fetch_bytes={1}", Interlocked.Read(ref _fetchCalls), Interlocked.Read(ref _fetchBytes));
    }
}
'@

Add-Type -TypeDefinition $src -Language CSharp

function Write-Head([string]$t) { Write-Host ""; Write-Host "== $t" }

# ---------- pre-flight ----------
if ($Action -eq 'cleanup') {
    Write-Head "cleanup"
    [MerlinCfSpike]::RootPath = $Root
    [MerlinCfSpike]::Unregister() | Out-Null
    Remove-Item $Root -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item $Cloud -Recurse -Force -ErrorAction SilentlyContinue
    "removido."
    return
}

$RootFull = [IO.Path]::GetFullPath($Root)
$DriveLetter = ([IO.Path]::GetPathRoot($RootFull)).Substring(0, 1)
$vol = Get-Volume -DriveLetter $DriveLetter
if ($vol -eq $null) { throw "Volume $DriveLetter`: nao encontrado." }
if ((Get-Item $RootFull -ErrorAction SilentlyContinue) -eq $null) { New-Item -ItemType Directory -Force -Path $RootFull | Out-Null }
Write-Head "pre-flight"
"root       : $RootFull"
"cloud      : $Cloud"
"volume     : $DriveLetter`: $($vol.FileSystem) / $($vol.DriveType) / $($vol.HealthStatus)"
"admin      : " + ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($vol.FileSystem -ne 'NTFS') { throw "Sync root precisa estar em NTFS. Volume $DriveLetter`: e $($vol.FileSystem)." }
if ($vol.DriveType -eq 'Network') { throw "Sync root precisa ser volume local. Volume $DriveLetter`: e $($vol.DriveType)." }

if ($Action -eq 'status') {
    Write-Head "status"
    foreach ($n in @('tiny.bin', 'mid.bin', 'big.bin')) {
        $p = Join-Path $Root $n
        if (Test-Path $p) {
            "{0,-8} logical={1,12} alloc={2,12} ondisk={3,12}" -f $n, (Get-Item $p).Length, [MerlinCfSpike]::Alloc($p), [MerlinCfSpike]::OnDisk($p)
        }
    }
    return
}

if ($Action -eq 'range') {
    Write-Head "range test: outro processo le 4 KiB (policy=$Policy modifier=$Modifier throttle=${ThrottleMs}ms/MiB hold=$HoldMs)"
    $huge = Join-Path $Root $Target
    $reader = Join-Path $env:TEMP 'merlin-range-reader.ps1'
    @'
param([string]$Path, [long]$Offset, [int]$Length, [int]$HoldMs)
$fs = [IO.File]::OpenRead($Path)
if ($Offset -gt 0) { [void]$fs.Seek($Offset, [IO.SeekOrigin]::Begin) }
$buf = New-Object byte[] $Length
$sw = [Diagnostics.Stopwatch]::StartNew()
$n = $fs.Read($buf, 0, $Length)
$sw.Stop()
Write-Output ("READ_DONE bytes={0} first={1} ms={2}" -f $n, $buf[0], $sw.ElapsedMilliseconds)
if ($HoldMs -lt 0) { [Environment]::Exit(0) }
Start-Sleep -Milliseconds $HoldMs
$fs.Close()
Write-Output "CLOSED"
'@ | Set-Content -Encoding ASCII $reader

    [MerlinCfSpike]::CloudRoot = $Cloud
    [MerlinCfSpike]::RootPath = $Root
    [MerlinCfSpike]::ThrottleMs = $ThrottleMs
    [MerlinCfSpike]::PolicyPrimary = $Policy
    [MerlinCfSpike]::PolicyModifier = $Modifier
    $hr = [MerlinCfSpike]::Register($Root)
    if ($hr -ne 0) { Write-Host ("register falhou hr=0x{0:X8}" -f $hr); return }
    [MerlinCfSpike]::Policy()
    [MerlinCfSpike]::Connect() | Out-Null
    $sizes = @{ 'tiny.bin' = 1024L; 'mid.bin' = 5242880L; 'big.bin' = 67108864L; 'huge.bin' = 536870912L }
    Remove-Item $huge -Force -ErrorAction SilentlyContinue
    "recriando placeholder $Target"
    [MerlinCfSpike]::Create(@($Target), @($sizes[$Target])) | Out-Null
    [MerlinCfSpike]::Dehydrate($huge) | Out-Null
    "antes: alloc={0} ondisk={1}" -f [MerlinCfSpike]::Alloc($huge), [MerlinCfSpike]::OnDisk($huge)
    $sw = [Diagnostics.Stopwatch]::StartNew()
    & powershell -NoProfile -ExecutionPolicy Bypass -File $reader -Path $huge -Offset 0 -Length 4096 -HoldMs $HoldMs
    $sw.Stop()
    if ($HoldMs -lt 0) { Start-Sleep -Seconds 3 }
    "child terminou em {0} ms" -f $sw.ElapsedMilliseconds
    "depois: alloc={0} ondisk={1}" -f [MerlinCfSpike]::Alloc($huge), [MerlinCfSpike]::OnDisk($huge)
    Write-Head "journal"
    [MerlinCfSpike]::Journal | ForEach-Object { $_ }
    [MerlinCfSpike]::Stats()
    [MerlinCfSpike]::Disconnect()
    return
}

# ---------- setup fake cloud ----------
Write-Head "fake cloud"
New-Item -ItemType Directory -Force -Path $Cloud | Out-Null
$spec = @(
    @{ Name = 'tiny.bin'; Size = 1KB },
    @{ Name = 'mid.bin';  Size = 5MB },
    @{ Name = 'big.bin';  Size = 64MB },
    @{ Name = 'huge.bin'; Size = 512MB }
)
foreach ($f in $spec) {
    $p = Join-Path $Cloud $f.Name
    if (-not (Test-Path $p) -or (Get-Item $p).Length -ne $f.Size) {
        $st = [IO.File]::Create($p)
        $st.SetLength($f.Size)
        # preenche com padrao verificavel
        $chunk = New-Object byte[] 65536
        for ($i = 0; $i -lt $chunk.Length; $i++) { $chunk[$i] = [byte](($i * 31 + 7) % 251) }
        $written = 0L
        while ($written -lt $f.Size) {
            $n = [Math]::Min($chunk.Length, $f.Size - $written)
            $st.Write($chunk, 0, $n)
            $written += $n
        }
        $st.Close()
    }
    "{0,-8} {1,12} bytes" -f $f.Name, (Get-Item $p).Length
}

# ---------- run ----------
Write-Head "register"
[MerlinCfSpike]::CloudRoot = $Cloud
[MerlinCfSpike]::Platform() | Out-Null
$hr = [MerlinCfSpike]::Register($Root)

if ($hr -ne 0) {
    Write-Host ""
    Write-Host ("FALHOU register hr=0x{0:X8}" -f $hr)
    Write-Host "0x80070005 = acesso negado (provavel identidade de pacote)"
    Write-Host "0x8007018B = volume sem suporte / nao NTFS"
    return
}

Write-Head "connect"
[MerlinCfSpike]::Connect() | Out-Null

Write-Head "placeholders"
[MerlinCfSpike]::Create(@('tiny.bin', 'mid.bin', 'big.bin', 'huge.bin'), @(1024L, 5242880L, 67108864L, 536870912L)) | Out-Null

$big = Join-Path $Root 'big.bin'
$mid = Join-Path $Root 'mid.bin'

function FreeBytes { (Get-Volume -DriveLetter $DriveLetter).SizeRemaining }
function Line([string]$tag) {
    "{0,-22} logical={1,10} alloc={2,10} ondisk={3,10} free_delta={4,10}" -f `
        $tag, (Get-Item $big).Length, [MerlinCfSpike]::Alloc($big), [MerlinCfSpike]::OnDisk($big), ($freeBase - (FreeBytes))
}

$freeBase = FreeBytes
Write-Head "depois de criar placeholders (nada aberto)"
Line "big.bin"
[MerlinCfSpike]::Policy()

Write-Head "A) ReadFile cru 4 KiB no offset 0 (sem flags)"
$freeBefore = FreeBytes
[MerlinCfSpike]::ReadRaw($big, 0, 4096, 0) | Out-Null
"free_delta = {0}" -f ($freeBefore - (FreeBytes))
Line "big.bin"

Write-Head "B) liberar espaco"
[MerlinCfSpike]::Dehydrate($big) | Out-Null
Line "big.bin"

Write-Head "C) ReadFile cru 4 KiB no offset 32 MiB (FILE_FLAG_RANDOM_ACCESS)"
$freeBefore = FreeBytes
[MerlinCfSpike]::ReadRaw($big, 32MB, 4096, 0x10000000) | Out-Null
"free_delta = {0}" -f ($freeBefore - (FreeBytes))
Line "big.bin"

Write-Head "D) liberar espaco + FileStream OpenRead 4 KiB (SequentialScan)"
[MerlinCfSpike]::Dehydrate($big) | Out-Null
$freeBefore = FreeBytes
$stream = [IO.File]::OpenRead($big)
$buf = New-Object byte[] 4096
$read = $stream.Read($buf, 0, 4096)
$stream.Close()
"lidos {0} bytes, free_delta = {1}" -f $read, ($freeBefore - (FreeBytes))
Line "big.bin"

Write-Head "E) liberar espaco + hidratacao total de mid.bin (5 MB)"
[MerlinCfSpike]::Dehydrate($big) | Out-Null
$freeBefore = FreeBytes
$stream = [IO.File]::OpenRead($mid)
$all = New-Object byte[] (5MB)
$n = 0
while (($r = $stream.Read($all, $n, $all.Length - $n)) -gt 0) { $n += $r }
$stream.Close()
"lidos {0} bytes, free_delta = {1}" -f $n, ($freeBefore - (FreeBytes))
"mid alloc={0} ondisk={1}" -f [MerlinCfSpike]::Alloc($mid), [MerlinCfSpike]::OnDisk($mid)
Line "big.bin"

Write-Head "F) huge.bin 512 MiB: ReadRaw 4 KiB no offset 0"
$huge = Join-Path $Root 'huge.bin'
"huge logical={0} alloc={1} ondisk={2}" -f (Get-Item $huge).Length, [MerlinCfSpike]::Alloc($huge), [MerlinCfSpike]::OnDisk($huge)
[MerlinCfSpike]::ReadRaw($huge, 0, 4096, 0) | Out-Null
"huge alloc={0} ondisk={1}" -f [MerlinCfSpike]::Alloc($huge), [MerlinCfSpike]::OnDisk($huge)

Write-Head "journal"
[MerlinCfSpike]::Journal | ForEach-Object { $_ }
[MerlinCfSpike]::Stats()

Write-Head "disconnect"
[MerlinCfSpike]::Disconnect()

Write-Host ""
Write-Host "Root permanece registrado para inspecao no Explorer: $Root"
Write-Host "Para remover: -Action cleanup"
