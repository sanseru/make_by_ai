using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Threading;
using OpcClassic.Common.ComServer;
using OpcClassic.Common.Interop;
using OpcClassic.Common.Tags;

namespace OpcDaEmulator
{
    internal sealed class GroupItem
    {
        public int ServerHandle;
        public int ClientHandle;
        public Tag Tag;
        public bool Active;
        public short RequestedVt;
        public bool HasSent;
        public object LastValue;
        public short LastQuality;
    }

    /// <summary>An OPC DA group with sync/async I/O and data-change subscriptions (IOPCDataCallback).</summary>
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class DaGroup : IOPCGroupStateMgt, IOPCItemMgt, IOPCSyncIO, IOPCAsyncIO2, IConnectionPointContainer, IDisposable
    {
        public const int MinUpdateRate = 100;

        private readonly DaServer _server;
        private readonly object _lock = new object();
        private readonly Dictionary<int, GroupItem> _items = new Dictionary<int, GroupItem>();
        private readonly ConnectionPoint _callback;
        private readonly ConnectionPointSet _points = new ConnectionPointSet();
        private int _nextItemHandle = 1;
        private int _nextCancelId = 1;
        private readonly HashSet<int> _pendingCancels = new HashSet<int>();
        private DateTime _nextUpdate = DateTime.MinValue;
        private bool _disposed;

        public int ServerHandle { get; }
        public string Name { get; private set; }
        public bool Active { get; private set; }
        public int UpdateRate { get; private set; }
        public int ClientHandle { get; private set; }
        public int TimeBias { get; private set; }
        public float Deadband { get; private set; }
        public int Lcid { get; private set; }
        public bool Enabled { get; private set; } = true;

        internal DaGroup(DaServer server, int serverHandle, string name, bool active, int updateRate, int hClient, int timeBias, float deadband, int lcid)
        {
            _server = server;
            ServerHandle = serverHandle;
            Name = name;
            Active = active;
            UpdateRate = updateRate;
            ClientHandle = hClient;
            TimeBias = timeBias;
            Deadband = deadband;
            Lcid = lcid;
            _callback = new ConnectionPoint(typeof(IOPCDataCallback), this, 1);
            _callback.Changed += () => { lock (_lock) foreach (var it in _items.Values) it.HasSent = false; };
            _points.Add(_callback);
            ServerLifetime.Track(this);
            DaScheduler.Add(this);
        }

        public int ItemCount { get { lock (_lock) return _items.Count; } }

        public static int ReviseRate(int requested) => requested < MinUpdateRate ? MinUpdateRate : requested;

        private TagDatabase Db => _server.Db;

        public void Dispose()
        {
            _disposed = true;
            DaScheduler.Remove(this);
            _callback.Clear();
        }

        // ------------------------------------------------------------------ IOPCGroupStateMgt

        public int GetState(out int pUpdateRate, out int pActive, out IntPtr ppName, out int pTimeBias, out float pPercentDeadband,
            out int pLCID, out int phClientGroup, out int phServerGroup)
        {
            pUpdateRate = UpdateRate;
            pActive = Active ? 1 : 0;
            ppName = ComMem.AllocString(Name);
            pTimeBias = TimeBias;
            pPercentDeadband = Deadband;
            pLCID = Lcid;
            phClientGroup = ClientHandle;
            phServerGroup = ServerHandle;
            return HR.S_OK;
        }

        public int SetState(IntPtr pRequestedUpdateRate, out int pRevisedUpdateRate, IntPtr pActive, IntPtr pTimeBias,
            IntPtr pPercentDeadband, IntPtr pLCID, IntPtr phClientGroup)
        {
            pRevisedUpdateRate = UpdateRate;
            var hr = HR.S_OK;
            if (pPercentDeadband != IntPtr.Zero)
            {
                var db = BitConverter.ToSingle(BitConverter.GetBytes(Marshal.ReadInt32(pPercentDeadband)), 0);
                if (db < 0 || db > 100) return HR.E_INVALIDARG;
                Deadband = db;
            }
            if (pRequestedUpdateRate != IntPtr.Zero)
            {
                var req = Marshal.ReadInt32(pRequestedUpdateRate);
                UpdateRate = ReviseRate(req);
                if (UpdateRate != req) hr = HR.OPC_S_UNSUPPORTEDRATE;
                pRevisedUpdateRate = UpdateRate;
            }
            if (pActive != IntPtr.Zero)
            {
                var active = Marshal.ReadInt32(pActive) != 0;
                lock (_lock)
                {
                    if (active && !Active) foreach (var it in _items.Values) it.HasSent = false;
                    Active = active;
                }
            }
            if (pTimeBias != IntPtr.Zero) TimeBias = Marshal.ReadInt32(pTimeBias);
            if (pLCID != IntPtr.Zero) Lcid = Marshal.ReadInt32(pLCID);
            if (phClientGroup != IntPtr.Zero) ClientHandle = Marshal.ReadInt32(phClientGroup);
            _nextUpdate = DateTime.MinValue;
            return hr;
        }

        public int SetName(string szName)
        {
            if (string.IsNullOrEmpty(szName)) return HR.E_INVALIDARG;
            if (_server.IsNameInUse(szName, this)) return HR.OPC_E_DUPLICATENAME;
            Name = szName;
            return HR.S_OK;
        }

        public int CloneGroup(string szName, ref Guid riid, out IntPtr ppUnk)
        {
            ppUnk = IntPtr.Zero;
            if (!string.IsNullOrEmpty(szName) && _server.IsNameInUse(szName, null)) return HR.OPC_E_DUPLICATENAME;
            var clone = _server.CreateGroup(szName, false, UpdateRate, ClientHandle, TimeBias, Deadband, Lcid);
            lock (_lock)
            {
                foreach (var it in _items.Values)
                    clone.AddItemInternal(it.Tag, it.ClientHandle, it.Active, it.RequestedVt, it.ServerHandle);
            }
            var hr = ComMem.QueryInterface(clone, ref riid, out ppUnk);
            if (hr < 0)
            {
                _server.RemoveGroup(clone.ServerHandle, 1);
                return HR.E_NOINTERFACE;
            }
            return HR.S_OK;
        }

        // ------------------------------------------------------------------ IOPCItemMgt

        private int ValidateDef(OPCITEMDEF def, out Tag tag)
        {
            tag = null;
            var id = def.szItemID == IntPtr.Zero ? null : Marshal.PtrToStringUni(def.szItemID);
            if (string.IsNullOrWhiteSpace(id)) return HR.OPC_E_INVALIDITEMID;
            tag = Db.Find(id);
            if (tag == null) return HR.OPC_E_UNKNOWNITEMID;
            if (!VariantConvert.IsSupported(def.vtRequestedDataType)) return HR.OPC_E_BADTYPE;
            return HR.S_OK;
        }

        private static IntPtr AllocResults(IReadOnlyList<OPCITEMRESULT> results)
        {
            var size = Marshal.SizeOf(typeof(OPCITEMRESULT));
            var p = ComMem.Alloc(size * results.Count);
            for (var i = 0; i < results.Count; i++) Marshal.StructureToPtr(results[i], p + i * size, false);
            return p;
        }

        private static OPCITEMDEF[] ReadDefs(IntPtr p, int count)
        {
            var size = Marshal.SizeOf(typeof(OPCITEMDEF));
            var defs = new OPCITEMDEF[count];
            for (var i = 0; i < count; i++) defs[i] = (OPCITEMDEF)Marshal.PtrToStructure(p + i * size, typeof(OPCITEMDEF));
            return defs;
        }

        internal int AddItemInternal(Tag tag, int hClient, bool active, short vt, int preferredHandle = 0)
        {
            lock (_lock)
            {
                var h = preferredHandle > 0 && !_items.ContainsKey(preferredHandle) ? preferredHandle : _nextItemHandle;
                _nextItemHandle = Math.Max(_nextItemHandle, h + 1);
                _items[h] = new GroupItem { ServerHandle = h, ClientHandle = hClient, Tag = tag, Active = active, RequestedVt = vt };
                return h;
            }
        }

        private static OPCITEMRESULT ResultFor(Tag tag, int handle) => new OPCITEMRESULT
        {
            hServer = handle,
            vtCanonicalDataType = tag?.CanonicalVt ?? VT.EMPTY,
            dwAccessRights = tag == null ? 0 : OpcConst.OPC_READABLE | (tag.Writable ? OpcConst.OPC_WRITEABLE : 0),
        };

        public int AddItems(int dwCount, IntPtr pItemArray, out IntPtr ppAddResults, out IntPtr ppErrors)
        {
            ppAddResults = ppErrors = IntPtr.Zero;
            if (dwCount <= 0 || pItemArray == IntPtr.Zero) return HR.E_INVALIDARG;
            try
            {
                var defs = ReadDefs(pItemArray, dwCount);
                var results = new OPCITEMRESULT[dwCount];
                var errors = new int[dwCount];
                for (var i = 0; i < dwCount; i++)
                {
                    errors[i] = ValidateDef(defs[i], out var tag);
                    if (errors[i] < 0) continue;
                    var h = AddItemInternal(tag, defs[i].hClient, defs[i].bActive != 0, defs[i].vtRequestedDataType);
                    results[i] = ResultFor(tag, h);
                }
                ppAddResults = AllocResults(results);
                ppErrors = ComMem.AllocInts(errors);
                Log.Debug($"AddItems '{Name}': {errors.Count(e => e >= 0)}/{dwCount} ok");
                return errors.Any(e => e < 0) ? HR.S_FALSE : HR.S_OK;
            }
            catch (Exception ex) { return DaServer.Fail("AddItems", ex); }
        }

        public int ValidateItems(int dwCount, IntPtr pItemArray, int bBlobUpdate, out IntPtr ppValidationResults, out IntPtr ppErrors)
        {
            ppValidationResults = ppErrors = IntPtr.Zero;
            if (dwCount <= 0 || pItemArray == IntPtr.Zero) return HR.E_INVALIDARG;
            var defs = ReadDefs(pItemArray, dwCount);
            var results = new OPCITEMRESULT[dwCount];
            var errors = new int[dwCount];
            for (var i = 0; i < dwCount; i++)
            {
                errors[i] = ValidateDef(defs[i], out var tag);
                if (errors[i] >= 0) results[i] = ResultFor(tag, 0);
            }
            ppValidationResults = AllocResults(results);
            ppErrors = ComMem.AllocInts(errors);
            return errors.Any(e => e < 0) ? HR.S_FALSE : HR.S_OK;
        }

        private int ForEachHandle(int dwCount, IntPtr phServer, out IntPtr ppErrors, Func<int, GroupItem, int> action)
        {
            ppErrors = IntPtr.Zero;
            if (dwCount <= 0 || phServer == IntPtr.Zero) return HR.E_INVALIDARG;
            var handles = ComMem.ReadInts(phServer, dwCount);
            var errors = new int[dwCount];
            lock (_lock)
            {
                for (var i = 0; i < dwCount; i++)
                    errors[i] = _items.TryGetValue(handles[i], out var it) ? action(i, it) : HR.OPC_E_INVALIDHANDLE;
            }
            ppErrors = ComMem.AllocInts(errors);
            return errors.Any(e => e < 0) ? HR.S_FALSE : HR.S_OK;
        }

        public int RemoveItems(int dwCount, IntPtr phServer, out IntPtr ppErrors) =>
            ForEachHandle(dwCount, phServer, out ppErrors, (i, it) => { _items.Remove(it.ServerHandle); return HR.S_OK; });

        public int SetActiveState(int dwCount, IntPtr phServer, int bActive, out IntPtr ppErrors) =>
            ForEachHandle(dwCount, phServer, out ppErrors, (i, it) =>
            {
                if (bActive != 0 && !it.Active) it.HasSent = false;
                it.Active = bActive != 0;
                return HR.S_OK;
            });

        public int SetClientHandles(int dwCount, IntPtr phServer, IntPtr phClient, out IntPtr ppErrors)
        {
            var clients = ComMem.ReadInts(phClient, dwCount);
            return ForEachHandle(dwCount, phServer, out ppErrors, (i, it) => { it.ClientHandle = clients[i]; return HR.S_OK; });
        }

        public int SetDatatypes(int dwCount, IntPtr phServer, IntPtr pRequestedDatatypes, out IntPtr ppErrors)
        {
            var types = ComMem.ReadShorts(pRequestedDatatypes, dwCount);
            return ForEachHandle(dwCount, phServer, out ppErrors, (i, it) =>
            {
                if (!VariantConvert.IsSupported(types[i])) return HR.OPC_E_BADTYPE;
                it.RequestedVt = types[i];
                it.HasSent = false;
                return HR.S_OK;
            });
        }

        public int CreateEnumerator(ref Guid riid, out IntPtr ppUnk)
        {
            ppUnk = IntPtr.Zero;
            return HR.E_NOTIMPL;
        }

        // ------------------------------------------------------------------ value access

        private struct ItemValue
        {
            public int ClientHandle;
            public object Value;
            public short Quality;
            public DateTime Timestamp;
            public int Error;
        }

        private ItemValue ReadItem(GroupItem it, DateTime now, bool fromCache)
        {
            var raw = it.Tag.CurrentValue(now, Db.UpdateMs, out var ts);
            var quality = fromCache && (!Active || !it.Active) ? OpcConst.QUALITY_OUT_OF_SERVICE : OpcConst.QUALITY_GOOD;
            var err = VariantConvert.TryChange(raw, it.RequestedVt, out var converted);
            if (err < 0) return new ItemValue { ClientHandle = it.ClientHandle, Value = null, Quality = OpcConst.QUALITY_BAD, Timestamp = ts, Error = err };
            return new ItemValue { ClientHandle = it.ClientHandle, Value = converted, Quality = quality, Timestamp = ts };
        }

        private int WriteItem(GroupItem it, object value)
        {
            if (!it.Tag.Writable) return HR.OPC_E_BADRIGHTS;
            try
            {
                it.Tag.Write(value, DateTime.UtcNow, Db.UpdateMs);
                Log.Debug($"Write {it.Tag.Name} = {value}");
                return HR.S_OK;
            }
            catch (OverflowException) { return HR.OPC_E_RANGE; }
            catch (Exception) { return HR.OPC_E_BADTYPE; }
        }

        // ------------------------------------------------------------------ IOPCSyncIO

        public int Read(int dwSource, int dwCount, IntPtr phServer, out IntPtr ppItemValues, out IntPtr ppErrors)
        {
            ppItemValues = ppErrors = IntPtr.Zero;
            if (dwCount <= 0 || phServer == IntPtr.Zero) return HR.E_INVALIDARG;
            if (dwSource != OpcConst.OPC_DS_CACHE && dwSource != OpcConst.OPC_DS_DEVICE) return HR.E_INVALIDARG;
            var handles = ComMem.ReadInts(phServer, dwCount);
            var now = DateTime.UtcNow;
            var values = new ItemValue[dwCount];
            lock (_lock)
            {
                for (var i = 0; i < dwCount; i++)
                    values[i] = _items.TryGetValue(handles[i], out var it)
                        ? ReadItem(it, now, dwSource == OpcConst.OPC_DS_CACHE)
                        : new ItemValue { Error = HR.OPC_E_INVALIDHANDLE };
            }
            var size = OpcItemState.Size;
            var p = ComMem.Alloc(size * dwCount);
            for (var i = 0; i < dwCount; i++)
            {
                var item = p + i * size;
                Marshal.WriteInt32(item, OpcItemState.OffsetClient, values[i].ClientHandle);
                Marshal.WriteInt64(item, OpcItemState.OffsetTimestamp, ComMem.ToFileTime(values[i].Error < 0 ? DateTime.MinValue : values[i].Timestamp));
                Marshal.WriteInt16(item, OpcItemState.OffsetQuality, values[i].Quality);
                ComMem.WriteVariant(item + OpcItemState.OffsetValue, values[i].Error < 0 ? null : values[i].Value);
            }
            ppItemValues = p;
            ppErrors = ComMem.AllocInts(values.Select(v => v.Error).ToList());
            return values.Any(v => v.Error < 0) ? HR.S_FALSE : HR.S_OK;
        }

        public int Write(int dwCount, IntPtr phServer, IntPtr pItemValues, out IntPtr ppErrors)
        {
            ppErrors = IntPtr.Zero;
            if (dwCount <= 0 || phServer == IntPtr.Zero || pItemValues == IntPtr.Zero) return HR.E_INVALIDARG;
            var values = ComMem.ReadVariants(pItemValues, dwCount);
            return ForEachHandle(dwCount, phServer, out ppErrors, (i, it) => WriteItem(it, values[i]));
        }

        // ------------------------------------------------------------------ IOPCAsyncIO2

        private IOPCDataCallback Sink => _callback.Sinks.FirstOrDefault() as IOPCDataCallback;

        public int Read(int dwCount, IntPtr phServer, int dwTransactionID, out int pdwCancelID, out IntPtr ppErrors)
        {
            pdwCancelID = 0; ppErrors = IntPtr.Zero;
            if (!_callback.HasSinks) return HR.CONNECT_E_NOCONNECTION;
            if (dwCount <= 0 || phServer == IntPtr.Zero) return HR.E_INVALIDARG;
            var valid = new List<GroupItem>();
            var hr = ForEachHandle(dwCount, phServer, out ppErrors, (i, it) => { valid.Add(it); return HR.S_OK; });
            if (valid.Count == 0) return hr;
            var cancel = NewCancelId();
            pdwCancelID = cancel;
            ThreadPool.QueueUserWorkItem(_ =>
            {
                if (!TakeCancel(cancel)) return;
                var now = DateTime.UtcNow;
                ItemValue[] values;
                lock (_lock) values = valid.Select(it => ReadItem(it, now, false)).ToArray();
                SendValues(dwTransactionID, values, isRead: true);
            });
            return hr;
        }

        public int Write(int dwCount, IntPtr phServer, IntPtr pItemValues, int dwTransactionID, out int pdwCancelID, out IntPtr ppErrors)
        {
            pdwCancelID = 0; ppErrors = IntPtr.Zero;
            if (!_callback.HasSinks) return HR.CONNECT_E_NOCONNECTION;
            if (dwCount <= 0 || phServer == IntPtr.Zero || pItemValues == IntPtr.Zero) return HR.E_INVALIDARG;
            var values = ComMem.ReadVariants(pItemValues, dwCount);
            var valid = new List<(GroupItem Item, object Value)>();
            var hr = ForEachHandle(dwCount, phServer, out ppErrors, (i, it) => { valid.Add((it, values[i])); return HR.S_OK; });
            if (valid.Count == 0) return hr;
            var cancel = NewCancelId();
            pdwCancelID = cancel;
            ThreadPool.QueueUserWorkItem(_ =>
            {
                if (!TakeCancel(cancel)) return;
                var errors = valid.Select(v => WriteItem(v.Item, v.Value)).ToArray();
                var clients = valid.Select(v => v.Item.ClientHandle).ToArray();
                var sink = Sink;
                if (sink == null) return;
                var pClients = ComMem.AllocInts(clients);
                var pErrors = ComMem.AllocInts(errors);
                try
                {
                    sink.OnWriteComplete(dwTransactionID, ClientHandle, errors.Any(e => e < 0) ? HR.S_FALSE : HR.S_OK,
                        clients.Length, pClients, pErrors);
                }
                catch (Exception ex) { OnCallbackError(sink, ex); }
                finally { ComMem.Free(pClients); ComMem.Free(pErrors); }
            });
            return hr;
        }

        public int Refresh2(int dwSource, int dwTransactionID, out int pdwCancelID)
        {
            pdwCancelID = 0;
            if (!_callback.HasSinks) return HR.CONNECT_E_NOCONNECTION;
            if (dwSource != OpcConst.OPC_DS_CACHE && dwSource != OpcConst.OPC_DS_DEVICE) return HR.E_INVALIDARG;
            List<GroupItem> active;
            lock (_lock) active = Active ? _items.Values.Where(i => i.Active).ToList() : new List<GroupItem>();
            if (active.Count == 0) return HR.E_FAIL;
            var cancel = NewCancelId();
            pdwCancelID = cancel;
            ThreadPool.QueueUserWorkItem(_ =>
            {
                if (!TakeCancel(cancel)) return;
                var now = DateTime.UtcNow;
                ItemValue[] values;
                lock (_lock)
                {
                    values = active.Select(it => ReadItem(it, now, false)).ToArray();
                    foreach (var it in active) Remember(it, values[active.IndexOf(it)]);
                }
                SendValues(dwTransactionID, values, isRead: false);
            });
            return HR.S_OK;
        }

        public int Cancel2(int dwCancelID)
        {
            bool removed;
            lock (_pendingCancels) removed = _pendingCancels.Remove(dwCancelID);
            if (!removed) return HR.E_FAIL;
            var sink = Sink;
            if (sink != null)
                ThreadPool.QueueUserWorkItem(_ =>
                {
                    try { sink.OnCancelComplete(0, ClientHandle); }
                    catch (Exception ex) { OnCallbackError(sink, ex); }
                });
            return HR.S_OK;
        }

        public int SetEnable(int bEnable)
        {
            if (!_callback.HasSinks) return HR.CONNECT_E_NOCONNECTION;
            Enabled = bEnable != 0;
            return HR.S_OK;
        }

        public int GetEnable(out int pbEnable)
        {
            pbEnable = Enabled ? 1 : 0;
            return _callback.HasSinks ? HR.S_OK : HR.CONNECT_E_NOCONNECTION;
        }

        private int NewCancelId()
        {
            lock (_pendingCancels)
            {
                var id = _nextCancelId++;
                _pendingCancels.Add(id);
                return id;
            }
        }

        private bool TakeCancel(int id)
        {
            lock (_pendingCancels) return _pendingCancels.Remove(id);
        }

        // ------------------------------------------------------------------ IConnectionPointContainer

        public void EnumConnectionPoints(out IEnumConnectionPoints ppEnum) => _points.Enum(out ppEnum);
        public void FindConnectionPoint(ref Guid riid, out IConnectionPoint ppCP) => _points.Find(ref riid, out ppCP);

        // ------------------------------------------------------------------ subscriptions

        private static void Remember(GroupItem it, ItemValue v)
        {
            it.HasSent = true;
            it.LastValue = v.Value;
            it.LastQuality = v.Quality;
        }

        private bool Changed(GroupItem it, ItemValue v)
        {
            if (!it.HasSent || it.LastQuality != v.Quality) return true;
            if (Equals(it.LastValue, v.Value)) return false;
            if (Deadband > 0 && it.Tag.IsAnalog && it.Tag.HasRange)
            {
                var a = Tag.ToDouble(it.LastValue);
                var b = Tag.ToDouble(v.Value);
                if (a.HasValue && b.HasValue)
                    return Math.Abs(b.Value - a.Value) > Deadband / 100.0 * (it.Tag.Max.Value - it.Tag.Min.Value);
            }
            return true;
        }

        /// <summary>Called by the scheduler; sends OnDataChange for changed active items when due.</summary>
        internal void Tick(DateTime now)
        {
            if (_disposed || !Active || !Enabled || now < _nextUpdate) return;
            var sink = Sink;
            if (sink == null) return;
            _nextUpdate = now.AddMilliseconds(UpdateRate);

            ItemValue[] changed;
            lock (_lock)
            {
                var list = new List<ItemValue>();
                foreach (var it in _items.Values)
                {
                    if (!it.Active) continue;
                    var v = ReadItem(it, now, false);
                    if (!Changed(it, v)) continue;
                    Remember(it, v);
                    list.Add(v);
                }
                changed = list.ToArray();
            }
            if (changed.Length == 0) return;
            _server.LastUpdate = now;
            SendValues(0, changed, isRead: false);
        }

        private void SendValues(int transactionId, ItemValue[] values, bool isRead)
        {
            var sink = Sink;
            if (sink == null || values.Length == 0) return;
            var n = values.Length;
            var pClients = ComMem.AllocInts(values.Select(v => v.ClientHandle).ToList());
            var pValues = ComMem.AllocVariants(values.Select(v => v.Error < 0 ? null : v.Value).ToList());
            var pQualities = ComMem.AllocShorts(values.Select(v => v.Quality).ToList());
            var pTimes = ComMem.AllocFileTimes(values.Select(v => v.Timestamp).ToList());
            var pErrors = ComMem.AllocInts(values.Select(v => v.Error).ToList());
            var masterQuality = values.All(v => (v.Quality & 0xC0) == 0xC0) ? HR.S_OK : HR.S_FALSE;
            var masterError = values.Any(v => v.Error < 0) ? HR.S_FALSE : HR.S_OK;
            try
            {
                if (isRead) sink.OnReadComplete(transactionId, ClientHandle, masterQuality, masterError, n, pClients, pValues, pQualities, pTimes, pErrors);
                else sink.OnDataChange(transactionId, ClientHandle, masterQuality, masterError, n, pClients, pValues, pQualities, pTimes, pErrors);
            }
            catch (Exception ex) { OnCallbackError(sink, ex); }
            finally
            {
                ComMem.Free(pClients);
                ComMem.FreeVariants(pValues, n);
                ComMem.Free(pQualities);
                ComMem.Free(pTimes);
                ComMem.Free(pErrors);
            }
        }

        private void OnCallbackError(object sink, Exception ex)
        {
            if (RpcErrors.IsDisconnected(ex))
            {
                Log.Warn($"Group '{Name}': client callback unreachable ({ex.Message.Trim()}); dropping subscription.");
                _callback.Drop(sink);
            }
            else Log.Warn($"Group '{Name}': callback failed: {ex.Message.Trim()}");
        }
    }

    /// <summary>Single MTA thread driving the update rate of all groups.</summary>
    internal static class DaScheduler
    {
        private static readonly List<WeakReference> Groups = new List<WeakReference>();
        private static Thread _thread;

        public static void Add(DaGroup g)
        {
            lock (Groups)
            {
                Groups.Add(new WeakReference(g));
                if (_thread == null)
                {
                    _thread = new Thread(Loop) { IsBackground = true, Name = "OPC DA update" };
                    _thread.SetApartmentState(ApartmentState.MTA);
                    _thread.Start();
                }
            }
        }

        public static void Remove(DaGroup g)
        {
            lock (Groups) Groups.RemoveAll(w => !w.IsAlive || ReferenceEquals(w.Target, g));
        }

        private static void Loop()
        {
            while (true)
            {
                DaGroup[] groups;
                lock (Groups)
                {
                    Groups.RemoveAll(w => !w.IsAlive);
                    groups = Groups.Select(w => w.Target as DaGroup).Where(g => g != null).ToArray();
                }
                var now = DateTime.UtcNow;
                foreach (var g in groups)
                {
                    try { g.Tick(now); }
                    catch (Exception ex) { Log.Error("Update failed: " + ex.Message); }
                }
                Thread.Sleep(20);
            }
        }
    }
}
