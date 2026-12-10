using System;
using FILETIME = System.Runtime.InteropServices.ComTypes.FILETIME;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Threading;
using OpcClassic.Common.ComServer;
using OpcClassic.Common.Interop;
using OpcClassic.Common.Tags;

namespace OpcHdaEmulator
{
    /// <summary>The OPC HDA server object: one instance per connected client.</summary>
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class HdaServer : IOPCHDA_Server, IOPCHDA_SyncRead, IOPCCommon, IConnectionPointContainer
    {
        private static readonly DateTime StartTime = DateTime.UtcNow;
        private static int _readCount;
        public static int ReadCount => Volatile.Read(ref _readCount);

        private readonly object _lock = new object();
        private readonly Dictionary<int, (Tag Tag, int Client)> _handles = new Dictionary<int, (Tag, int)>();
        private readonly ConnectionPoint _shutdown;
        private readonly ConnectionPointSet _points = new ConnectionPointSet();
        private int _nextHandle = 1;
        private int _lcid = 0x409;

        public TagDatabase Db { get; }
        public HdaHistory History { get; }

        /// <summary>Overridable clock (tests).</summary>
        public Func<DateTime> Clock { get; set; } = () => DateTime.UtcNow;

        public HdaServer(TagDatabase db)
        {
            Db = db;
            History = new HdaHistory(db.HdaRawIntervalSeconds);
            _shutdown = new ConnectionPoint(typeof(IOPCShutdown), this);
            _points.Add(_shutdown);
            ServerLifetime.Track(this);
            Log.Info("Client connected");
        }

        public int HandleCount { get { lock (_lock) return _handles.Count; } }

        // ------------------------------------------------------------------ IOPCHDA_Server

        private static readonly (int Id, string Name, string Desc, short Vt)[] Attributes =
        {
            (OpcConst.OPCHDA_DATA_TYPE, "Data Type", "Data type of the item", VT.I2),
            (OpcConst.OPCHDA_DESCRIPTION, "Description", "Description of the item", VT.BSTR),
            (OpcConst.OPCHDA_ENG_UNITS, "Eng Units", "Engineering units", VT.BSTR),
            (OpcConst.OPCHDA_STEPPED, "Stepped", "Values are stepped (not interpolated)", VT.BOOL),
            (OpcConst.OPCHDA_ARCHIVING, "Archiving", "Item is being historized", VT.BOOL),
            (OpcConst.OPCHDA_NORMAL_MAXIMUM, "Normal Maximum", "Upper limit of the normal range", VT.R8),
            (OpcConst.OPCHDA_NORMAL_MINIMUM, "Normal Minimum", "Lower limit of the normal range", VT.R8),
            (OpcConst.OPCHDA_ITEMID, "Item ID", "Fully qualified item ID", VT.BSTR),
        };

        private static object AttributeValue(Tag t, int id)
        {
            switch (id)
            {
                case OpcConst.OPCHDA_DATA_TYPE: return t.CanonicalVt;
                case OpcConst.OPCHDA_DESCRIPTION: return t.Description ?? "";
                case OpcConst.OPCHDA_ENG_UNITS: return t.Unit ?? "";
                case OpcConst.OPCHDA_STEPPED: return t.IsStepped;
                case OpcConst.OPCHDA_ARCHIVING: return true;
                case OpcConst.OPCHDA_NORMAL_MAXIMUM: return t.Hi;
                case OpcConst.OPCHDA_NORMAL_MINIMUM: return t.Lo;
                case OpcConst.OPCHDA_ITEMID: return t.Name;
                default: return null;
            }
        }

        public int GetItemAttributes(out int pdwCount, out IntPtr ppdwAttrID, out IntPtr ppszAttrName, out IntPtr ppszAttrDesc, out IntPtr ppvtAttrDataType)
        {
            pdwCount = Attributes.Length;
            ppdwAttrID = ComMem.AllocInts(Attributes.Select(a => a.Id).ToList());
            ppszAttrName = ComMem.AllocStrings(Attributes.Select(a => a.Name).ToList());
            ppszAttrDesc = ComMem.AllocStrings(Attributes.Select(a => a.Desc).ToList());
            ppvtAttrDataType = ComMem.AllocShorts(Attributes.Select(a => a.Vt).ToList());
            return HR.S_OK;
        }

        public int GetAggregates(out int pdwCount, out IntPtr ppdwAggrID, out IntPtr ppszAggrName, out IntPtr ppszAggrDesc)
        {
            var a = HdaHistory.Aggregates;
            pdwCount = a.Length;
            ppdwAggrID = ComMem.AllocInts(a.Select(x => x.Id).ToList());
            ppszAggrName = ComMem.AllocStrings(a.Select(x => x.Name).ToList());
            ppszAggrDesc = ComMem.AllocStrings(a.Select(x => x.Desc).ToList());
            return HR.S_OK;
        }

        public int GetHistorianStatus(out int pwStatus, out IntPtr pftCurrentTime, out IntPtr pftStartTime, out short pwMajorVersion,
            out short wMinorVersion, out short pwBuildNumber, out int pdwMaxReturnValues, out IntPtr ppszStatusString, out IntPtr ppszVendorInfo)
        {
            var v = typeof(HdaServer).Assembly.GetName().Version;
            pwStatus = OpcConst.OPCHDA_UP;
            pftCurrentTime = ComMem.AllocFileTimes(new[] { Clock() });
            pftStartTime = ComMem.AllocFileTimes(new[] { StartTime });
            pwMajorVersion = (short)v.Major;
            wMinorVersion = (short)v.Minor;
            pwBuildNumber = (short)Math.Max(v.Build, 0);
            pdwMaxReturnValues = HdaHistory.MaxReturnValues;
            ppszStatusString = ComMem.AllocString("Up");
            ppszVendorInfo = ComMem.AllocString(Program.Info.VendorInfo);
            return HR.S_OK;
        }

        public int GetItemHandles(int dwCount, IntPtr pszItemID, IntPtr phClient, out IntPtr pphServer, out IntPtr ppErrors)
        {
            pphServer = ppErrors = IntPtr.Zero;
            if (dwCount <= 0 || pszItemID == IntPtr.Zero || phClient == IntPtr.Zero) return HR.E_INVALIDARG;
            var ids = ComMem.ReadStrings(pszItemID, dwCount);
            var clients = ComMem.ReadInts(phClient, dwCount);
            var handles = new int[dwCount];
            var errors = new int[dwCount];
            lock (_lock)
            {
                for (var i = 0; i < dwCount; i++)
                {
                    if (string.IsNullOrWhiteSpace(ids[i])) { errors[i] = HR.OPC_E_INVALIDITEMID; continue; }
                    var t = Db.Find(ids[i]);
                    if (t == null) { errors[i] = HR.OPC_E_UNKNOWNITEMID; continue; }
                    handles[i] = _nextHandle++;
                    _handles[handles[i]] = (t, clients[i]);
                }
            }
            pphServer = ComMem.AllocInts(handles);
            ppErrors = ComMem.AllocInts(errors);
            return errors.Any(e => e < 0) ? HR.S_FALSE : HR.S_OK;
        }

        public int ReleaseItemHandles(int dwCount, IntPtr phServer, out IntPtr ppErrors)
        {
            ppErrors = IntPtr.Zero;
            if (dwCount <= 0 || phServer == IntPtr.Zero) return HR.E_INVALIDARG;
            var handles = ComMem.ReadInts(phServer, dwCount);
            var errors = new int[dwCount];
            lock (_lock)
                for (var i = 0; i < dwCount; i++)
                    errors[i] = _handles.Remove(handles[i]) ? HR.S_OK : HR.OPC_E_INVALIDHANDLE;
            ppErrors = ComMem.AllocInts(errors);
            return errors.Any(e => e < 0) ? HR.S_FALSE : HR.S_OK;
        }

        public int ValidateItemIDs(int dwCount, IntPtr pszItemID, out IntPtr ppErrors)
        {
            ppErrors = IntPtr.Zero;
            if (dwCount <= 0 || pszItemID == IntPtr.Zero) return HR.E_INVALIDARG;
            var ids = ComMem.ReadStrings(pszItemID, dwCount);
            var errors = ids.Select(id => string.IsNullOrWhiteSpace(id) ? HR.OPC_E_INVALIDITEMID
                                        : Db.Find(id) == null ? HR.OPC_E_UNKNOWNITEMID : HR.S_OK).ToArray();
            ppErrors = ComMem.AllocInts(errors);
            return errors.Any(e => e < 0) ? HR.S_FALSE : HR.S_OK;
        }

        public int CreateBrowse(int dwCount, IntPtr pdwAttrID, IntPtr pOperator, IntPtr vFilter, out IntPtr pphBrowser, out IntPtr ppErrors)
        {
            pphBrowser = ppErrors = IntPtr.Zero;
            if (dwCount < 0) return HR.E_INVALIDARG;
            var attrs = ComMem.ReadInts(pdwAttrID, dwCount);
            var ops = ComMem.ReadInts(pOperator, dwCount);
            var values = dwCount > 0 && vFilter != IntPtr.Zero ? ComMem.ReadVariants(vFilter, dwCount) : new object[dwCount];
            var errors = new int[dwCount];
            var filters = new List<Func<Tag, bool>>();
            for (var i = 0; i < dwCount; i++)
            {
                var f = MakeFilter(attrs[i], ops[i], values[i], out errors[i]);
                if (f != null) filters.Add(f);
            }
            var browser = new HdaBrowser(Db, filters);
            var iid = typeof(IOPCHDA_Browser).GUID;
            var hr = ComMem.QueryInterface(browser, ref iid, out pphBrowser);
            if (hr < 0) return hr;
            ppErrors = ComMem.AllocInts(errors);
            return errors.Any(e => e != HR.S_OK) ? HR.S_FALSE : HR.S_OK;
        }

        private static Func<Tag, bool> MakeFilter(int attr, int op, object value, out int error)
        {
            error = HR.S_OK;
            if (Attributes.All(a => a.Id != attr)) { error = HR.OPC_E_INVALIDATTRID; return null; }
            if (op < OpcConst.OPCHDA_EQUAL || op > OpcConst.OPCHDA_NOTEQUAL) { error = HR.E_INVALIDARG; return null; }
            if (value is string s)
            {
                if (op != OpcConst.OPCHDA_EQUAL && op != OpcConst.OPCHDA_NOTEQUAL) { error = HR.OPC_W_NOFILTER; return null; }
                return t =>
                {
                    var match = TagDatabase.MatchFilter(Convert.ToString(AttributeValue(t, attr)), s);
                    return op == OpcConst.OPCHDA_EQUAL ? match : !match;
                };
            }
            var target = Tag.ToDouble(value);
            if (!target.HasValue) { error = HR.OPC_W_NOFILTER; return null; }
            return t =>
            {
                var v = Tag.ToDouble(AttributeValue(t, attr));
                if (!v.HasValue) return false;
                switch (op)
                {
                    case OpcConst.OPCHDA_EQUAL: return v.Value == target.Value;
                    case OpcConst.OPCHDA_LESS: return v.Value < target.Value;
                    case OpcConst.OPCHDA_LESSEQUAL: return v.Value <= target.Value;
                    case OpcConst.OPCHDA_GREATER: return v.Value > target.Value;
                    case OpcConst.OPCHDA_GREATEREQUAL: return v.Value >= target.Value;
                    default: return v.Value != target.Value;
                }
            };
        }

        // ------------------------------------------------------------------ IOPCHDA_SyncRead

        private (Tag Tag, int Client)? Lookup(int handle)
        {
            lock (_lock) return _handles.TryGetValue(handle, out var e) ? e : ((Tag, int)?)null;
        }

        private struct ItemResult
        {
            public int Client;
            public int Aggregate;
            public List<HdaValue> Values;
        }

        private static IntPtr AllocItems(IReadOnlyList<ItemResult> items)
        {
            var size = Marshal.SizeOf(typeof(OPCHDA_ITEM));
            var p = ComMem.Alloc(size * items.Count);
            for (var i = 0; i < items.Count; i++)
            {
                var vals = items[i].Values ?? new List<HdaValue>();
                var item = new OPCHDA_ITEM
                {
                    hClient = items[i].Client,
                    haAggregate = items[i].Aggregate,
                    dwCount = vals.Count,
                    pftTimeStamps = ComMem.AllocFileTimes(vals.Select(v => v.Time).ToList()),
                    pdwQualities = ComMem.AllocInts(vals.Select(v => v.Quality).ToList()),
                    pvDataValues = ComMem.AllocVariants(vals.Select(v => v.Value).ToList()),
                };
                Marshal.StructureToPtr(item, p + i * size, false);
            }
            return p;
        }

        public int ReadRaw(IntPtr htStartTime, IntPtr htEndTime, int dwNumValues, int bBounds, int dwNumItems, IntPtr phServer,
            out IntPtr ppItemValues, out IntPtr ppErrors)
        {
            ppItemValues = ppErrors = IntPtr.Zero;
            Interlocked.Increment(ref _readCount);
            if (dwNumItems <= 0 || phServer == IntPtr.Zero || dwNumValues < 0) return HR.E_INVALIDARG;
            var now = Clock();
            if (HdaTime.Read(htStartTime, now, out var start) < 0 || HdaTime.Read(htEndTime, now, out var end) < 0) return HR.E_INVALIDARG;
            if (start == null && end == null) return HR.E_INVALIDARG;
            if ((start == null || end == null) && dwNumValues == 0) return HR.E_INVALIDARG;
            if (dwNumValues > HdaHistory.MaxReturnValues) return HR.OPC_E_MAXEXCEEDED;
            HdaTime.WriteBack(htStartTime, start);
            HdaTime.WriteBack(htEndTime, end);

            var handles = ComMem.ReadInts(phServer, dwNumItems);
            var results = new ItemResult[dwNumItems];
            var errors = new int[dwNumItems];
            var limit = dwNumValues > 0 ? dwNumValues : HdaHistory.MaxReturnValues;
            for (var i = 0; i < dwNumItems; i++)
            {
                var e = Lookup(handles[i]);
                if (e == null) { errors[i] = HR.OPC_E_INVALIDHANDLE; continue; }
                results[i].Client = e.Value.Client;
                results[i].Values = RawValues(e.Value.Tag, start, end, bBounds != 0, limit, now, out errors[i]);
            }
            ppItemValues = AllocItems(results);
            ppErrors = ComMem.AllocInts(errors);
            Log.Debug($"ReadRaw {start:u} .. {end:u}: {results.Sum(r => r.Values?.Count ?? 0)} values");
            return errors.Any(x => x < 0) ? HR.S_FALSE : HR.S_OK;
        }

        private List<HdaValue> RawValues(Tag tag, DateTime? start, DateTime? end, bool bounds, int limit, DateTime now, out int error)
        {
            error = HR.S_OK;
            List<HdaValue> list;
            var forward = start.HasValue && (!end.HasValue || start.Value <= end.Value);
            if (forward)
            {
                var from = start.Value;
                var to = end ?? now;
                if (to > now) to = now;
                list = History.RawRange(tag, from, to, limit + 1);
                // End time is exclusive unless it equals the start time.
                if (end.HasValue && end.Value != from) list.RemoveAll(v => v.Time >= end.Value);
                if (bounds)
                {
                    if (list.Count == 0 || list[0].Time != from) list.Insert(0, BoundBefore(tag, from, now));
                    if (end.HasValue && list.Count <= limit) list.Add(BoundAfter(tag, end.Value, now));
                }
            }
            else
            {
                var from = start ?? end.Value;
                var to = start.HasValue ? end.Value : DateTime.MinValue.AddYears(1980);
                var top = from > now ? now : from;
                list = History.RawRangeDescending(tag, top, to, limit + 1);
                if (start.HasValue) list.RemoveAll(v => v.Time <= end.Value && end.Value != start.Value);
                if (bounds)
                {
                    if (list.Count == 0 || list[0].Time != from) list.Insert(0, from > now ? BoundAfter(tag, from, now) : BoundAfterOrAt(tag, from, now));
                    if (start.HasValue && list.Count <= limit) list.Add(BoundBefore(tag, end.Value, now));
                }
            }
            if (list.Count > limit)
            {
                list.RemoveRange(limit, list.Count - limit);
                error = HR.OPC_S_MOREDATA;
            }
            else if (list.Count == 0) error = HR.OPC_S_NODATA;
            return list;
        }

        private HdaValue BoundBefore(Tag tag, DateTime t, DateTime now)
        {
            var f = History.Floor(t > now ? now : t);
            return History.Raw(tag, f);
        }

        private HdaValue BoundAfterOrAt(Tag tag, DateTime t, DateTime now)
        {
            var c = History.Ceil(t);
            return c > now ? new HdaValue(t, null, OpcConst.OPCHDA_NOBOUND) : History.Raw(tag, c);
        }

        private HdaValue BoundAfter(Tag tag, DateTime t, DateTime now) => BoundAfterOrAt(tag, t, now);

        public int ReadProcessed(IntPtr htStartTime, IntPtr htEndTime, FILETIME ftResampleInterval, int dwNumItems, IntPtr phServer,
            IntPtr haAggregate, out IntPtr ppItemValues, out IntPtr ppErrors)
        {
            ppItemValues = ppErrors = IntPtr.Zero;
            Interlocked.Increment(ref _readCount);
            if (dwNumItems <= 0 || phServer == IntPtr.Zero || haAggregate == IntPtr.Zero) return HR.E_INVALIDARG;
            var now = Clock();
            if (HdaTime.Read(htStartTime, now, out var start) < 0 || HdaTime.Read(htEndTime, now, out var end) < 0) return HR.E_INVALIDARG;
            if (start == null || end == null || start.Value == end.Value) return HR.E_INVALIDARG;
            HdaTime.WriteBack(htStartTime, start);
            HdaTime.WriteBack(htEndTime, end);

            var span = (end.Value - start.Value).Duration();
            var intervalTicks = ComMem.FromFILETIME(ftResampleInterval);
            if (intervalTicks < 0) return HR.E_INVALIDARG;
            var interval = intervalTicks == 0 ? span : TimeSpan.FromTicks(intervalTicks);
            var count = (long)Math.Ceiling(span.Ticks / (double)interval.Ticks);
            if (count > HdaHistory.MaxReturnValues) return HR.OPC_E_MAXEXCEEDED;
            var forward = start.Value < end.Value;

            var handles = ComMem.ReadInts(phServer, dwNumItems);
            var aggregates = ComMem.ReadInts(haAggregate, dwNumItems);
            var results = new ItemResult[dwNumItems];
            var errors = new int[dwNumItems];
            for (var i = 0; i < dwNumItems; i++)
            {
                results[i].Aggregate = aggregates[i];
                var e = Lookup(handles[i]);
                if (e == null) { errors[i] = HR.OPC_E_INVALIDHANDLE; continue; }
                results[i].Client = e.Value.Client;
                if (!HdaHistory.IsSupportedAggregate(aggregates[i])) { errors[i] = HR.OPC_E_INVALIDAGGREGATE; continue; }
                if (e.Value.Tag.Type == TagType.String && aggregates[i] != OpcConst.OPCHDA_COUNT && aggregates[i] != OpcConst.OPCHDA_START
                    && aggregates[i] != OpcConst.OPCHDA_END && aggregates[i] != OpcConst.OPCHDA_INTERPOLATIVE)
                {
                    errors[i] = HR.OPC_E_NOT_AVAIL;
                    continue;
                }
                var values = new List<HdaValue>();
                for (long k = 0; k < count; k++)
                {
                    DateTime a, b, ts;
                    if (forward)
                    {
                        a = start.Value + TimeSpan.FromTicks(interval.Ticks * k);
                        b = a + interval;
                        if (b > end.Value) b = end.Value;
                        ts = a;
                    }
                    else
                    {
                        b = start.Value - TimeSpan.FromTicks(interval.Ticks * k);
                        a = b - interval;
                        if (a < end.Value) a = end.Value;
                        ts = b;
                    }
                    values.Add(History.Aggregate(e.Value.Tag, aggregates[i], a, b, ts, now));
                }
                results[i].Values = values;
                if (values.All(v => (v.Quality & OpcConst.OPCHDA_NODATA) != 0)) errors[i] = HR.OPC_S_NODATA;
            }
            ppItemValues = AllocItems(results);
            ppErrors = ComMem.AllocInts(errors);
            Log.Debug($"ReadProcessed {start:u} .. {end:u} interval {interval}: {count} intervals x {dwNumItems} items");
            return errors.Any(x => x < 0) ? HR.S_FALSE : HR.S_OK;
        }

        public int ReadAtTime(int dwNumTimeStamps, IntPtr ftTimeStamps, int dwNumItems, IntPtr phServer, out IntPtr ppItemValues, out IntPtr ppErrors)
        {
            ppItemValues = ppErrors = IntPtr.Zero;
            Interlocked.Increment(ref _readCount);
            if (dwNumTimeStamps <= 0 || ftTimeStamps == IntPtr.Zero || dwNumItems <= 0 || phServer == IntPtr.Zero) return HR.E_INVALIDARG;
            if (dwNumTimeStamps > HdaHistory.MaxReturnValues) return HR.OPC_E_MAXEXCEEDED;
            var now = Clock();
            var times = ComMem.ReadInt64s(ftTimeStamps, dwNumTimeStamps).Select(ComMem.FromFileTime).ToArray();
            var handles = ComMem.ReadInts(phServer, dwNumItems);
            var results = new ItemResult[dwNumItems];
            var errors = new int[dwNumItems];
            for (var i = 0; i < dwNumItems; i++)
            {
                var e = Lookup(handles[i]);
                if (e == null) { errors[i] = HR.OPC_E_INVALIDHANDLE; continue; }
                results[i].Client = e.Value.Client;
                results[i].Values = times.Select(t => History.At(e.Value.Tag, t, now)).ToList();
            }
            ppItemValues = AllocItems(results);
            ppErrors = ComMem.AllocInts(errors);
            return errors.Any(x => x < 0) ? HR.S_FALSE : HR.S_OK;
        }

        public int ReadModified(IntPtr htStartTime, IntPtr htEndTime, int dwNumValues, int dwNumItems, IntPtr phServer, out IntPtr ppItemValues, out IntPtr ppErrors)
        {
            ppItemValues = ppErrors = IntPtr.Zero;
            if (dwNumItems <= 0 || phServer == IntPtr.Zero) return HR.E_INVALIDARG;
            var now = Clock();
            if (HdaTime.Read(htStartTime, now, out var start) < 0 || HdaTime.Read(htEndTime, now, out var end) < 0) return HR.E_INVALIDARG;
            HdaTime.WriteBack(htStartTime, start);
            HdaTime.WriteBack(htEndTime, end);
            // The emulator's history is never edited, so there are no modified values.
            var handles = ComMem.ReadInts(phServer, dwNumItems);
            var size = Marshal.SizeOf(typeof(OPCHDA_MODIFIEDITEM));
            var p = ComMem.Alloc(size * dwNumItems);
            var errors = new int[dwNumItems];
            for (var i = 0; i < dwNumItems; i++)
            {
                var e = Lookup(handles[i]);
                errors[i] = e == null ? HR.OPC_E_INVALIDHANDLE : HR.OPC_S_NODATA;
                Marshal.StructureToPtr(new OPCHDA_MODIFIEDITEM { hClient = e?.Client ?? 0 }, p + i * size, false);
            }
            ppItemValues = p;
            ppErrors = ComMem.AllocInts(errors);
            return errors.Any(x => x < 0) ? HR.S_FALSE : HR.S_OK;
        }

        public int ReadAttribute(IntPtr htStartTime, IntPtr htEndTime, int hServer, int dwNumAttributes, IntPtr pdwAttributeIDs,
            out IntPtr ppAttributeValues, out IntPtr ppErrors)
        {
            ppAttributeValues = ppErrors = IntPtr.Zero;
            if (dwNumAttributes <= 0 || pdwAttributeIDs == IntPtr.Zero) return HR.E_INVALIDARG;
            var e = Lookup(hServer);
            if (e == null) return HR.OPC_E_INVALIDHANDLE;
            var now = Clock();
            if (HdaTime.Read(htStartTime, now, out var start) < 0 || HdaTime.Read(htEndTime, now, out var end) < 0) return HR.E_INVALIDARG;
            HdaTime.WriteBack(htStartTime, start);
            HdaTime.WriteBack(htEndTime, end);
            var ts = start ?? now;
            var ids = ComMem.ReadInts(pdwAttributeIDs, dwNumAttributes);
            var size = Marshal.SizeOf(typeof(OPCHDA_ATTRIBUTE));
            var p = ComMem.Alloc(size * dwNumAttributes);
            var errors = new int[dwNumAttributes];
            for (var i = 0; i < dwNumAttributes; i++)
            {
                var attr = new OPCHDA_ATTRIBUTE { hClient = e.Value.Client, dwAttributeID = ids[i] };
                if (Attributes.Any(a => a.Id == ids[i]))
                {
                    attr.dwNumValues = 1;
                    attr.ftTimeStamps = ComMem.AllocFileTimes(new[] { ts });
                    attr.vAttributeValues = ComMem.AllocVariants(new[] { AttributeValue(e.Value.Tag, ids[i]) });
                    // Attributes never change in the emulator: only the current value exists.
                    errors[i] = end.HasValue ? HR.OPC_S_CURRENTVALUE : HR.S_OK;
                }
                else errors[i] = HR.OPC_E_INVALIDATTRID;
                Marshal.StructureToPtr(attr, p + i * size, false);
            }
            ppAttributeValues = p;
            ppErrors = ComMem.AllocInts(errors);
            return errors.Any(x => x < 0) ? HR.S_FALSE : HR.S_OK;
        }

        // ------------------------------------------------------------------ IOPCCommon

        public int SetLocaleID(int dwLcid)
        {
            if (dwLcid != 0 && dwLcid != 0x409 && dwLcid != 0x400 && dwLcid != 0x800) return HR.E_INVALIDARG;
            _lcid = dwLcid;
            return HR.S_OK;
        }

        public int GetLocaleID(out int pdwLcid) { pdwLcid = _lcid; return HR.S_OK; }

        public int QueryAvailableLocaleIDs(out int pdwCount, out IntPtr pdwLcid)
        {
            var ids = new[] { 0x409, 0x400, 0x800, 0 };
            pdwCount = ids.Length;
            pdwLcid = ComMem.AllocInts(ids);
            return HR.S_OK;
        }

        public int GetErrorString(int dwError, out IntPtr ppString)
        {
            ppString = ComMem.AllocString(HR.Describe(dwError));
            return HR.S_OK;
        }

        public int SetClientName(string szName)
        {
            Log.Info($"Client name: {szName}");
            return HR.S_OK;
        }

        // ------------------------------------------------------------------ IConnectionPointContainer

        public void EnumConnectionPoints(out IEnumConnectionPoints ppEnum) => _points.Enum(out ppEnum);
        public void FindConnectionPoint(ref Guid riid, out IConnectionPoint ppCP) => _points.Find(ref riid, out ppCP);

        public void SendShutdown(string reason)
        {
            foreach (var sink in _shutdown.Sinks)
            {
                try { ((IOPCShutdown)sink).ShutdownRequest(reason); }
                catch (Exception ex) { Log.Debug("ShutdownRequest failed: " + ex.Message); }
            }
            _shutdown.Clear();
        }
    }
}
