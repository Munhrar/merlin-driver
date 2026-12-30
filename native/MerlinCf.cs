// MerlinCf.exe - provedor CfAPI do Merlin Driver.
// Compilado com csc.exe do .NET Framework 4.x (sem MSVC/WinRT). x64.
// Fala com o Electron por stdin/stdout, uma linha por mensagem, ASCII + campos em base64.
//
// Protocolo (Electron -> helper):
//   CREATE <id> <n>            + n linhas: <b64rel> <size> <isDir 0|1> <mtimeUnix>
//   DEHYDRATE <id> <b64rel>
//   HYDRATE <id> <b64rel>
//   PIN <id> <b64rel> <state>     (1=CF_PIN_STATE_PINNED, 2=CF_PIN_STATE_UNPINNED)
//   STAT <id> <b64rel>
//   DELETE <id> <b64rel>
//   PING <id>
//   DATA <fetchId> <b64chunk> | END <fetchId> | FAIL <fetchId> <b64msg>
//   QUIT
// Helper -> Electron:
//   READY <build>
//   OK <id> [payload...] / ERR <id> <b64msg>
//   FETCH <fetchId> <b64rel> <offset> <length>
//   CANCEL <fetchId>
//   PROGRESS <fetchId> <done> <total>
//   FETCHED <fetchId> <sent> <total> <received> <status>
//   LOG <b64msg>

using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace MerlinDriver
{
    public static class MerlinCf
    {
        // ---------- structs (cfapi.h, x64) ----------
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
        static extern int CfRegisterSyncRoot(string path, ref CF_SYNC_REGISTRATION reg, ref CF_SYNC_POLICIES pol, uint flags);

        [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        static extern int CfConnectSyncRoot(string path, IntPtr table, IntPtr context, uint flags, out CF_CONNECTION_KEY key);

        [DllImport("cldapi.dll", ExactSpelling = true)]
        static extern int CfDisconnectSyncRoot(CF_CONNECTION_KEY key);

        [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        static extern int CfUnregisterSyncRoot(string path);

        [DllImport("cldapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        static extern int CfCreatePlaceholders(string baseDir, [In, Out] CF_PLACEHOLDER_CREATE_INFO[] arr, uint count, uint flags, out uint processed);

        [DllImport("cldapi.dll", ExactSpelling = true)]
        static extern int CfExecute(ref CF_OPERATION_INFO info, ref CF_OPERATION_PARAMETERS parms);

        [DllImport("cldapi.dll", ExactSpelling = true)]
        static extern int CfGetPlaceholderInfo(IntPtr handle, int cls, IntPtr buffer, uint length, out uint returned);

        [DllImport("cldapi.dll", ExactSpelling = true)]
        static extern int CfDehydratePlaceholder(IntPtr handle, long offset, long length, uint flags, IntPtr overlapped);

        [DllImport("cldapi.dll", ExactSpelling = true)]
        static extern int CfHydratePlaceholder(IntPtr handle, long offset, long length, uint flags, IntPtr overlapped);

        [DllImport("cldapi.dll", ExactSpelling = true)]
        static extern int CfSetPinState(IntPtr handle, int pinState, uint flags, IntPtr overlapped);

        [DllImport("cldapi.dll", ExactSpelling = true)]
        static extern int CfGetPlatformInfo(out CF_PLATFORM_INFO info);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sec, uint disp, uint flags, IntPtr tmpl);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool DeleteFileW(string path);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool RemoveDirectoryW(string path);

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool CloseHandle(IntPtr handle);

        // ---------- estado ----------
        [UnmanagedFunctionPointer(CallingConvention.Winapi)]
        delegate void CfCallback(IntPtr info, IntPtr parms);

        const int CHUNK = 1048576;
        const uint FILE_ATTRIBUTE_DIRECTORY = 0x10;
        const uint FILE_ATTRIBUTE_NORMAL = 0x80;
        const uint FLAG_DISABLE_ON_DEMAND_POPULATION = 1;
        const uint FLAG_MARK_IN_SYNC = 2;

        static string _root;
        static CF_CONNECTION_KEY _key;
        static bool _connected;
        static CfCallback _fetchCb;
        static CfCallback _cancelCb;
        static GCHandle _table;
        static StreamWriter _out;
        static readonly object _outLock = new object();
        static int _nextFetchId;
        static readonly ConcurrentDictionary<int, FetchSession> _sessions = new ConcurrentDictionary<int, FetchSession>();

        class FetchSession
        {
            public int Id;
            public string Rel;
            public long Off;
            public long Len;
            public BlockingCollection<byte[]> Queue = new BlockingCollection<byte[]>();
            public volatile bool Cancelled;
            public volatile bool Failed;
            public string Error;
            public long Received;
        }

        static void Emit(string line)
        {
            lock (_outLock)
            {
                try { _out.Write(line); _out.Write("\n"); _out.Flush(); } catch { }
            }
        }

        static string B64(string s) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(s)); }
        static string UnB64(string s) { return Encoding.UTF8.GetString(Convert.FromBase64String(s)); }
        static string Hex(int hr) { return "0x" + ((uint)hr).ToString("X8", CultureInfo.InvariantCulture); }
        static long ParseLong(string s) { return long.Parse(s, CultureInfo.InvariantCulture); }
        static int ParseInt(string s) { return int.Parse(s, CultureInfo.InvariantCulture); }
        static void Log(string msg) { Emit("LOG " + B64(msg)); }

        static IntPtr OpenDac(string path)
        {
            // WRITE_DAC | READ_ATTRIBUTES: nao pede FILE_READ_DATA, logo nao dispara hidratacao.
            IntPtr h = CreateFileW(path, 0x00040000u | 0x00000080u, 7, IntPtr.Zero, 3, 0x02000000u, IntPtr.Zero);
            if (h == new IntPtr(-1)) return IntPtr.Zero;
            return h;
        }

        static IntPtr OpenRead(string path)
        {
            IntPtr h = CreateFileW(path, 0x80000000u | 0x00040000u, 7, IntPtr.Zero, 3, 0x02000000u, IntPtr.Zero);
            if (h == new IntPtr(-1)) return IntPtr.Zero;
            return h;
        }

        static int RegisterSyncRoot(string root)
        {
            CF_SYNC_REGISTRATION reg = new CF_SYNC_REGISTRATION();
            reg.StructSize = (uint)Marshal.SizeOf(typeof(CF_SYNC_REGISTRATION));
            reg.ProviderName = Marshal.StringToHGlobalUni("Merlin Driver");
            reg.ProviderVersion = Marshal.StringToHGlobalUni("1.1.0");

            CF_SYNC_POLICIES pol = new CF_SYNC_POLICIES();
            pol.StructSize = (uint)Marshal.SizeOf(typeof(CF_SYNC_POLICIES));
            pol.Hydration.Primary = 0;   // CF_HYDRATION_POLICY_PARTIAL
            pol.Hydration.Modifier = 0;
            pol.Population.Primary = 3;  // CF_POPULATION_POLICY_ALWAYS_FULL
            pol.Population.Modifier = 0;
            pol.InSync = 0x00000100;     // TRACK_FILE_LAST_WRITE_TIME
            pol.HardLink = 0;

            try
            {
                return CfRegisterSyncRoot(root, ref reg, ref pol, 4 /* MARK_IN_SYNC_ON_ROOT */);
            }
            finally
            {
                Marshal.FreeHGlobal(reg.ProviderName);
                Marshal.FreeHGlobal(reg.ProviderVersion);
            }
        }

        static int Connect()
        {
            _fetchCb = new CfCallback(OnFetch);
            _cancelCb = new CfCallback(OnCancel);

            CF_CALLBACK_REGISTRATION[] table = new CF_CALLBACK_REGISTRATION[3];
            table[0].Type = 0; // CF_CALLBACK_TYPE_FETCH_DATA
            table[0].Callback = Marshal.GetFunctionPointerForDelegate(_fetchCb);
            table[1].Type = 2; // CF_CALLBACK_TYPE_CANCEL_FETCH_DATA
            table[1].Callback = Marshal.GetFunctionPointerForDelegate(_cancelCb);
            table[2].Type = -1; // CF_CALLBACK_TYPE_NONE
            table[2].Callback = IntPtr.Zero;

            _table = GCHandle.Alloc(table, GCHandleType.Pinned);
            return CfConnectSyncRoot(_root, _table.AddrOfPinnedObject(), IntPtr.Zero, 6 /* PROCESS_INFO | FULL_FILE_PATH */, out _key);
        }

        static void Disconnect()
        {
            if (_connected)
            {
                CfDisconnectSyncRoot(_key);
                _connected = false;
            }
            if (_table.IsAllocated) _table.Free();
        }

        // ---------- callbacks ----------
        static void OnFetch(IntPtr ip, IntPtr pp)
        {
            try
            {
                CF_CALLBACK_INFO info = (CF_CALLBACK_INFO)Marshal.PtrToStructure(ip, typeof(CF_CALLBACK_INFO));
                CF_CALLBACK_PARAMETERS p = (CF_CALLBACK_PARAMETERS)Marshal.PtrToStructure(pp, typeof(CF_CALLBACK_PARAMETERS));

                byte[] idBytes = new byte[info.FileIdentityLength];
                Marshal.Copy(info.FileIdentity, idBytes, 0, idBytes.Length);
                string rel = Encoding.Unicode.GetString(idBytes);

                FetchSession s = new FetchSession();
                s.Id = Interlocked.Increment(ref _nextFetchId);
                s.Rel = rel;
                s.Off = p.RequiredFileOffset;
                s.Len = p.RequiredLength;
                _sessions[s.Id] = s;

                CF_CONNECTION_KEY key = info.ConnectionKey;
                long transferKey = info.TransferKey;
                long optOff = p.OptionalFileOffset;
                long optLen = p.OptionalLength;

                Emit("FETCH " + s.Id + " " + B64(rel) + " " + s.Off + " " + s.Len);
                Log("FETCH " + rel + " req=[" + s.Off + "," + (s.Off + s.Len) + ") opt=[" + optOff + "," + (optOff + optLen) + ")");

                ThreadPool.QueueUserWorkItem(delegate(object st) { FetchWorker(s, key, transferKey); });
            }
            catch (Exception ex)
            {
                Log("OnFetch error: " + ex.Message);
            }
        }

        static void OnCancel(IntPtr ip, IntPtr pp)
        {
            try
            {
                long o = Marshal.ReadInt64(pp, 16);
                long l = Marshal.ReadInt64(pp, 24);
                bool any = false;
                foreach (KeyValuePair<int, FetchSession> kv in _sessions)
                {
                    FetchSession s = kv.Value;
                    if (s.Off == o && s.Len == l)
                    {
                        any = true;
                        if (!s.Cancelled)
                        {
                            s.Cancelled = true;
                            Emit("CANCEL " + s.Id);
                        }
                    }
                }
                if (!any)
                {
                    foreach (KeyValuePair<int, FetchSession> kv in _sessions)
                    {
                        FetchSession s = kv.Value;
                        if (!s.Cancelled)
                        {
                            s.Cancelled = true;
                            Emit("CANCEL " + s.Id);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Log("OnCancel error: " + ex.Message);
            }
        }

        static void FetchWorker(FetchSession s, CF_CONNECTION_KEY key, long transferKey)
        {
            byte[] stage = new byte[CHUNK];
            int staged = 0;
            long sent = 0;
            int status = 0;
            bool aborted = false;
            try
            {
                foreach (byte[] data in s.Queue.GetConsumingEnumerable())
                {
                    if (s.Cancelled) continue; // drena ate END
                    int pos = 0;
                    while (pos < data.Length && !s.Cancelled)
                    {
                        int take = Math.Min(CHUNK - staged, data.Length - pos);
                        Buffer.BlockCopy(data, pos, stage, staged, take);
                        staged += take;
                        pos += take;
                        s.Received += take;
                        if (staged == CHUNK)
                        {
                            int hr = Transfer(key, transferKey, stage, CHUNK, s.Off + sent, 0);
                            if (hr != 0) { status = hr; aborted = true; break; }
                            sent += CHUNK;
                            staged = 0;
                            if ((sent % (16L * CHUNK)) == 0) Emit("PROGRESS " + s.Id + " " + sent + " " + s.Len);
                        }
                    }
                    if (aborted || s.Cancelled) break;
                }

                if (!aborted && !s.Cancelled)
                {
                    if (s.Failed)
                    {
                        status = unchecked((int)0xC0000001); // STATUS_UNSUCCESSFUL
                        TransferStatus(key, transferKey, status);
                    }
                    else
                    {
                        if (staged > 0)
                        {
                            int hr = Transfer(key, transferKey, stage, staged, s.Off + sent, 0);
                            if (hr != 0) status = hr;
                            sent += staged;
                            staged = 0;
                        }
                        if (status == 0 && s.Received != s.Len)
                        {
                            status = unchecked((int)0x8007017C); // ERROR_CLOUD_FILE_INVALID_REQUEST
                            TransferStatus(key, transferKey, unchecked((int)0xC0000001));
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Log("FetchWorker error: " + ex.Message);
            }
            finally
            {
                FetchSession removed;
                _sessions.TryRemove(s.Id, out removed);
            }
            Emit("FETCHED " + s.Id + " " + sent + " " + s.Len + " " + s.Received + " " + status);
        }

        static int Transfer(CF_CONNECTION_KEY key, long transferKey, byte[] data, int length, long offset, int status)
        {
            CF_OPERATION_INFO oi = new CF_OPERATION_INFO();
            oi.StructSize = (uint)Marshal.SizeOf(typeof(CF_OPERATION_INFO));
            oi.Type = 0; // CF_OPERATION_TYPE_TRANSFER_DATA
            oi.ConnectionKey = key;
            oi.TransferKey = transferKey;

            CF_OPERATION_PARAMETERS op = new CF_OPERATION_PARAMETERS();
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
                return CfExecute(ref oi, ref op);
            }
            finally
            {
                if (h.IsAllocated) h.Free();
            }
        }

        static int TransferStatus(CF_CONNECTION_KEY key, long transferKey, int status)
        {
            return Transfer(key, transferKey, null, 0, 0, status);
        }

        static void SendOk(int id, string payload)
        {
            if (payload == null || payload.Length == 0) Emit("OK " + id);
            else Emit("OK " + id + " " + payload);
        }

        static void SendErr(int id, string payload)
        {
            if (payload == null) payload = "erro";
            Emit("ERR " + id + " " + B64(payload));
        }

        // ---------- comandos ----------
        class CreateItem
        {
            public string Rel;
            public long Size;
            public bool IsDir;
            public long Mtime;
        }

        static void OpCreate(int id, List<CreateItem> items)
        {
            int created = 0;
            int skipped = 0;
            int failed = 0;
            string firstErr = null;
            long now = DateTime.UtcNow.ToFileTimeUtc();
            DateTime epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);

            foreach (CreateItem it in items)
            {
                string relNorm = it.Rel.Replace('/', Path.DirectorySeparatorChar).Trim(Path.DirectorySeparatorChar);
                int slash = relNorm.LastIndexOf(Path.DirectorySeparatorChar);
                string parentRel = slash >= 0 ? relNorm.Substring(0, slash) : "";
                string leaf = slash >= 0 ? relNorm.Substring(slash + 1) : relNorm;
                string baseDir = parentRel.Length == 0 ? _root : Path.Combine(_root, parentRel);

                if (!Directory.Exists(baseDir))
                {
                    failed++;
                    if (firstErr == null) firstErr = "pai inexistente: " + parentRel + " (" + relNorm + ")";
                    continue;
                }

                CF_PLACEHOLDER_CREATE_INFO[] arr = new CF_PLACEHOLDER_CREATE_INFO[1];
                IntPtr namePtr = Marshal.StringToHGlobalUni(leaf);
                byte[] idBytes = Encoding.Unicode.GetBytes(relNorm);
                IntPtr idPtr = Marshal.AllocHGlobal(idBytes.Length);
                try
                {
                    Marshal.Copy(idBytes, 0, idPtr, idBytes.Length);

                    long mtimeFt = it.Mtime > 0 ? epoch.AddSeconds(it.Mtime).ToFileTimeUtc() : now;
                    arr[0].RelativeFileName = namePtr;
                    arr[0].FsMetadata.BasicInfo.CreationTime = now;
                    arr[0].FsMetadata.BasicInfo.LastAccessTime = mtimeFt;
                    arr[0].FsMetadata.BasicInfo.LastWriteTime = mtimeFt;
                    arr[0].FsMetadata.BasicInfo.ChangeTime = mtimeFt;
                    arr[0].FsMetadata.BasicInfo.FileAttributes = it.IsDir ? FILE_ATTRIBUTE_DIRECTORY : FILE_ATTRIBUTE_NORMAL;
                    arr[0].FsMetadata.FileSize = it.IsDir ? 0 : it.Size;
                    arr[0].FileIdentity = idPtr;
                    arr[0].FileIdentityLength = (uint)idBytes.Length;
                    arr[0].Flags = it.IsDir
                        ? (FLAG_DISABLE_ON_DEMAND_POPULATION | FLAG_MARK_IN_SYNC)
                        : FLAG_MARK_IN_SYNC;

                    uint processed;
                    int hr = CfCreatePlaceholders(baseDir, arr, 1, 0, out processed);
                    int r = arr[0].Result;

                    if (r == 0 && hr == 0)
                    {
                        created++;
                    }
                    else if (r == unchecked((int)0x800700B7) || r == unchecked((int)0x80070050))
                    {
                        skipped++;
                    }
                    else
                    {
                        failed++;
                        if (firstErr == null)
                        {
                            firstErr = relNorm + ": hr=" + Hex(hr) + " result=" + Hex(r);
                        }
                    }
                }
                finally
                {
                    Marshal.FreeHGlobal(namePtr);
                    Marshal.FreeHGlobal(idPtr);
                }
            }

            if (failed > 0 && created == 0)
                SendErr(id, (firstErr == null ? "falha ao criar placeholders" : firstErr));
            else
                SendOk(id, created + " " + skipped + " " + failed + (firstErr != null ? " " + B64(firstErr) : ""));
        }

        static string FullPath(string rel)
        {
            return Path.Combine(_root, rel.Replace('/', Path.DirectorySeparatorChar));
        }

        static void OpDehydrate(int id, string rel)
        {
            string path = FullPath(rel);
            IntPtr h = OpenDac(path);
            if (h == IntPtr.Zero)
            {
                SendErr(id, "open falhou err=" + Marshal.GetLastWin32Error());
                return;
            }
            try
            {
                int hr = CfDehydratePlaceholder(h, 0, -1, 0, IntPtr.Zero);
                if (hr == 0) SendOk(id, "0"); else SendErr(id, "dehydrate hr=" + Hex(hr));
            }
            finally { CloseHandle(h); }
        }

        static void OpHydrate(int id, string rel)
        {
            string path = FullPath(rel);
            IntPtr h = OpenRead(path);
            if (h == IntPtr.Zero)
            {
                SendErr(id, "open falhou err=" + Marshal.GetLastWin32Error());
                return;
            }
            try
            {
                int hr = CfHydratePlaceholder(h, 0, -1, 0, IntPtr.Zero);
                if (hr == 0) SendOk(id, "0");
                else SendErr(id, "hydrate hr=" + Hex(hr));
            }
            finally { CloseHandle(h); }
        }

        static void OpPin(int id, string rel, int state)
        {
            string path = FullPath(rel);
            IntPtr h = OpenDac(path);
            if (h == IntPtr.Zero)
            {
                SendErr(id, "open falhou err=" + Marshal.GetLastWin32Error());
                return;
            }
            try
            {
                int hr = CfSetPinState(h, state, 0, IntPtr.Zero);
                if (hr == 0) SendOk(id, "0"); else SendErr(id, "pin hr=" + Hex(hr));
            }
            finally { CloseHandle(h); }
        }

        static void OpStat(int id, string rel)
        {
            string path = FullPath(rel);
            IntPtr h = OpenDac(path);
            if (h == IntPtr.Zero)
            {
                SendOk(id, "-1 -1 -1");
                return;
            }
            try
            {
                IntPtr buf = Marshal.AllocHGlobal(2048);
                try
                {
                    uint returned;
                    int hr = CfGetPlaceholderInfo(h, 1 /* CF_PLACEHOLDER_INFO_STANDARD */, buf, 2048, out returned);
                    if (hr != 0)
                    {
                        SendOk(id, "-1 -1 -1");
                        return;
                    }
                    long onDisk = Marshal.ReadInt64(buf, 0);
                    int pin = Marshal.ReadInt32(buf, 32);
                    int insync = Marshal.ReadInt32(buf, 36);
                    SendOk(id, onDisk + " " + pin + " " + insync);
                }
                finally { Marshal.FreeHGlobal(buf); }
            }
            finally { CloseHandle(h); }
        }

        static void OpDelete(int id, string rel)
        {
            string path = FullPath(rel);
            bool ok;
            if (Directory.Exists(path)) ok = RemoveDirectoryW(path);
            else ok = DeleteFileW(path);
            if (ok) SendOk(id, "0");
            else
            {
                int err = Marshal.GetLastWin32Error();
                if (err == 2 || err == 3) SendOk(id, "0"); // ja nao existe
                else SendErr(id, "delete err=" + err);
            }
        }

        // ---------- protocolo ----------
        static void HandleLine(string line)
        {
            if (line.Length == 0) return;
            string[] p = line.Split(' ');
            string cmd = p[0];

            if (cmd == "DATA" && p.Length >= 3)
            {
                int fid = ParseInt(p[1]);
                FetchSession s;
                if (!_sessions.TryGetValue(fid, out s)) return;
                if (s.Cancelled) return;
                try { s.Queue.Add(Convert.FromBase64String(p[2])); } catch { }
                return;
            }
            if (cmd == "END" && p.Length >= 2)
            {
                int fid = ParseInt(p[1]);
                FetchSession s;
                if (_sessions.TryGetValue(fid, out s))
                {
                    try { s.Queue.CompleteAdding(); } catch { }
                }
                return;
            }
            if (cmd == "FAIL" && p.Length >= 3)
            {
                int fid = ParseInt(p[1]);
                FetchSession s;
                if (_sessions.TryGetValue(fid, out s))
                {
                    s.Error = UnB64(p[2]);
                    s.Failed = true;
                    try { s.Queue.CompleteAdding(); } catch { }
                }
                return;
            }
            if (cmd == "QUIT")
            {
                Emit("BYE");
                Disconnect();
                Environment.Exit(0);
                return;
            }
            if (cmd == "PING" && p.Length >= 2)
            {
                int id = ParseInt(p[1]);
                SendOk(id, "pong");
                return;
            }
            if (cmd == "UNREGISTER" && p.Length >= 2)
            {
                int id = ParseInt(p[1]);
                ThreadPool.QueueUserWorkItem(delegate(object st)
                {
                    Disconnect();
                    int hr = CfUnregisterSyncRoot(_root);
                    SendOk(id, hr.ToString(CultureInfo.InvariantCulture));
                    Emit("BYE");
                    Environment.Exit(0);
                });
                return;
            }
            if (cmd == "CREATE" && p.Length >= 3)
            {
                int id = ParseInt(p[1]);
                int n = ParseInt(p[2]);
                List<CreateItem> items = new List<CreateItem>(n);
                StreamReader stdin = _stdin;
                for (int i = 0; i < n; i++)
                {
                    string row = stdin.ReadLine();
                    if (row == null) break;
                    string[] f = row.Split(' ');
                    if (f.Length < 4) continue;
                    CreateItem it = new CreateItem();
                    it.Rel = UnB64(f[0]);
                    it.Size = ParseLong(f[1]);
                    it.IsDir = f[2] == "1";
                    it.Mtime = ParseLong(f[3]);
                    items.Add(it);
                }
                ThreadPool.QueueUserWorkItem(delegate(object st) { OpCreate(id, items); });
                return;
            }
            if (cmd == "DEHYDRATE" && p.Length >= 3)
            {
                int id = ParseInt(p[1]);
                string rel = UnB64(p[2]);
                ThreadPool.QueueUserWorkItem(delegate(object st) { OpDehydrate(id, rel); });
                return;
            }
            if (cmd == "HYDRATE" && p.Length >= 3)
            {
                int id = ParseInt(p[1]);
                string rel = UnB64(p[2]);
                ThreadPool.QueueUserWorkItem(delegate(object st) { OpHydrate(id, rel); });
                return;
            }
            if (cmd == "PIN" && p.Length >= 4)
            {
                int id = ParseInt(p[1]);
                string rel = UnB64(p[2]);
                int state = ParseInt(p[3]);
                ThreadPool.QueueUserWorkItem(delegate(object st) { OpPin(id, rel, state); });
                return;
            }
            if (cmd == "STAT" && p.Length >= 3)
            {
                int id = ParseInt(p[1]);
                string rel = UnB64(p[2]);
                ThreadPool.QueueUserWorkItem(delegate(object st) { OpStat(id, rel); });
                return;
            }
            if (cmd == "DELETE" && p.Length >= 3)
            {
                int id = ParseInt(p[1]);
                string rel = UnB64(p[2]);
                ThreadPool.QueueUserWorkItem(delegate(object st) { OpDelete(id, rel); });
                return;
            }
            Log("comando desconhecido: " + cmd);
        }

        static StreamReader _stdin;

        public static int Main(string[] args)
        {
            _out = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false), 65536);
            _out.AutoFlush = true;
            _stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false), false, 65536);

            string root = null;
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (args[i] == "--root") root = args[i + 1];
            }
            if (root == null)
            {
                Emit("FATAL " + B64("--root obrigatorio"));
                return 2;
            }
            _root = Path.GetFullPath(root);
            if (!Directory.Exists(_root))
            {
                Emit("FATAL " + B64("pasta nao existe: " + _root));
                return 2;
            }

            int hrReg = RegisterSyncRoot(_root);
            Log("register " + _root + " hr=" + Hex(hrReg));

            int hrCon = Connect();
            if (hrCon != 0)
            {
                Emit("FATAL " + B64("CfConnectSyncRoot hr=" + Hex(hrCon) + " (register=" + Hex(hrReg) + ")"));
                return 3;
            }
            _connected = true;

            CF_PLATFORM_INFO pi;
            string build = "?";
            if (CfGetPlatformInfo(out pi) == 0)
                build = pi.BuildNumber + "." + pi.RevisionNumber + " int=" + Hex((int)pi.IntegrationNumber);
            Emit("READY " + build);

            try
            {
                string line;
                while ((line = _stdin.ReadLine()) != null)
                {
                    HandleLine(line);
                }
            }
            catch (Exception ex)
            {
                Log("loop error: " + ex.Message);
            }
            finally
            {
                Disconnect();
            }
            return 0;
        }
    }
}
