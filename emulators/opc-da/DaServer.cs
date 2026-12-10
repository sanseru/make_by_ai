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
    /// <summary>The OPC DA server object: one instance per connected client (CoCreateInstance).</summary>
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class DaServer : IOPCServer, IOPCCommon, IOPCBrowseServerAddressSpace, IOPCItemProperties, IConnectionPointContainer
    {
        private static int _nextGroupHandle = 1;
        private static readonly DateTime StartTime = DateTime.UtcNow;

        private readonly object _lock = new object();
        private readonly Dictionary<int, DaGroup> _groups = new Dictionary<int, DaGroup>();
        private readonly ConnectionPoint _shutdown;
        private readonly ConnectionPointSet _points = new ConnectionPointSet();
        private string _browsePosition = "";
        private int _lcid = 0x409;

        public TagDatabase Db { get; }
        public string ClientName { get; private set; } = "?";
        internal DateTime LastUpdate = DateTime.MinValue;

        public DaServer(TagDatabase db)
        {
            Db = db;
            _shutdown = new ConnectionPoint(typeof(IOPCShutdown), this);
            _points.Add(_shutdown);
            ServerLifetime.Track(this);
            Log.Info("Client connected");
        }

        public int GroupCount { get { lock (_lock) return _groups.Count; } }
        public int ItemCount { get { lock (_lock) return _groups.Values.Sum(g => g.ItemCount); } }

        internal bool IsNameInUse(string name, DaGroup except)
        {
            lock (_lock) return _groups.Values.Any(g => g != except && string.Equals(g.Name, name, StringComparison.OrdinalIgnoreCase));
        }

        internal DaGroup CreateGroup(string name, bool active, int updateRate, int hClient, int timeBias, float deadband, int lcid)
        {
            lock (_lock)
            {
                if (string.IsNullOrEmpty(name))
                {
                    var i = _groups.Count + 1;
                    do name = "Group" + i++; while (IsNameInUse(name, null));
                }
                var h = Interlocked.Increment(ref _nextGroupHandle);
                var g = new DaGroup(this, h, name, active, updateRate, hClient, timeBias, deadband, lcid);
                _groups[h] = g;
                return g;
            }
        }

        // ------------------------------------------------------------------ IOPCServer

        public int AddGroup(string szName, int bActive, int dwRequestedUpdateRate, int hClientGroup, IntPtr pTimeBias,
            IntPtr pPercentDeadband, int dwLCID, out int phServerGroup, out int pRevisedUpdateRate, ref Guid riid, out IntPtr ppUnk)
        {
            phServerGroup = 0; pRevisedUpdateRate = 0; ppUnk = IntPtr.Zero;
            try
            {
                if (!string.IsNullOrEmpty(szName) && IsNameInUse(szName, null)) return HR.OPC_E_DUPLICATENAME;
                var deadband = pPercentDeadband == IntPtr.Zero ? 0f : ReadFloat(pPercentDeadband);
                if (deadband < 0 || deadband > 100) return HR.E_INVALIDARG;
                var timeBias = pTimeBias == IntPtr.Zero ? (int)-TimeZoneInfo.Local.GetUtcOffset(DateTime.Now).TotalMinutes : Marshal.ReadInt32(pTimeBias);

                var revised = DaGroup.ReviseRate(dwRequestedUpdateRate);
                var g = CreateGroup(szName, bActive != 0, revised, hClientGroup, timeBias, deadband, dwLCID);
                var hr = ComMem.QueryInterface(g, ref riid, out ppUnk);
                if (hr < 0)
                {
                    lock (_lock) _groups.Remove(g.ServerHandle);
                    g.Dispose();
                    return HR.E_NOINTERFACE;
                }
                phServerGroup = g.ServerHandle;
                pRevisedUpdateRate = revised;
                Log.Debug($"AddGroup '{g.Name}' rate={revised} active={bActive != 0}");
                return revised != dwRequestedUpdateRate ? HR.OPC_S_UNSUPPORTEDRATE : HR.S_OK;
            }
            catch (Exception ex) { return Fail("AddGroup", ex); }
        }

        public int GetErrorString(int dwError, int dwLocale, out IntPtr ppString)
        {
            ppString = ComMem.AllocString(HR.Describe(dwError));
            return HR.S_OK;
        }

        public int GetGroupByName(string szName, ref Guid riid, out IntPtr ppUnk)
        {
            ppUnk = IntPtr.Zero;
            if (string.IsNullOrEmpty(szName)) return HR.E_INVALIDARG;
            DaGroup g;
            lock (_lock) g = _groups.Values.FirstOrDefault(x => string.Equals(x.Name, szName, StringComparison.OrdinalIgnoreCase));
            if (g == null) return HR.E_INVALIDARG;
            return ComMem.QueryInterface(g, ref riid, out ppUnk) < 0 ? HR.E_NOINTERFACE : HR.S_OK;
        }

        public int GetStatus(out IntPtr ppServerStatus)
        {
            var now = DateTime.UtcNow;
            var version = typeof(DaServer).Assembly.GetName().Version;
            var st = new OPCSERVERSTATUS
            {
                ftStartTime = ComMem.ToFILETIME(StartTime),
                ftCurrentTime = ComMem.ToFILETIME(now),
                ftLastUpdateTime = ComMem.ToFILETIME(LastUpdate == DateTime.MinValue ? StartTime : LastUpdate),
                dwServerState = OpcConst.OPC_STATUS_RUNNING,
                dwGroupCount = GroupCount,
                dwBandWidth = -1, // 0xFFFFFFFF = unknown
                wMajorVersion = (short)version.Major,
                wMinorVersion = (short)version.Minor,
                wBuildNumber = (short)Math.Max(version.Build, 0),
                szVendorInfo = ComMem.AllocString(Program.Info.VendorInfo),
            };
            ppServerStatus = ComMem.Alloc(Marshal.SizeOf(typeof(OPCSERVERSTATUS)));
            Marshal.StructureToPtr(st, ppServerStatus, false);
            return HR.S_OK;
        }

        public int RemoveGroup(int hServerGroup, int bForce)
        {
            DaGroup g;
            lock (_lock)
            {
                if (!_groups.TryGetValue(hServerGroup, out g)) return HR.E_INVALIDARG;
                _groups.Remove(hServerGroup);
            }
            Log.Debug($"RemoveGroup '{g.Name}'");
            g.Dispose();
            return HR.S_OK;
        }

        public int CreateGroupEnumerator(int dwScope, ref Guid riid, out IntPtr ppUnk)
        {
            ppUnk = IntPtr.Zero;
            List<DaGroup> groups;
            lock (_lock) groups = _groups.Values.ToList();
            // There are no public groups in this server.
            if (dwScope == OpcConst.OPC_ENUM_PUBLIC || dwScope == OpcConst.OPC_ENUM_PUBLIC_CONNECTIONS) groups.Clear();
            else if (dwScope < 1 || dwScope > 6) return HR.E_INVALIDARG;

            object e;
            if (riid == typeof(IEnumStringRaw).GUID) e = new EnumString(groups.Select(g => g.Name));
            else if (riid == typeof(IEnumUnknownRaw).GUID) e = new EnumUnknown(groups.Cast<object>());
            else return HR.E_NOINTERFACE;
            var hr = ComMem.QueryInterface(e, ref riid, out ppUnk);
            if (hr < 0) return hr;
            return groups.Count == 0 ? HR.S_FALSE : HR.S_OK;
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

        public int GetErrorString(int dwError, out IntPtr ppString) => GetErrorString(dwError, _lcid, out ppString);

        public int SetClientName(string szName)
        {
            ClientName = szName ?? "";
            Log.Info($"Client name: {ClientName}");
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

        // ------------------------------------------------------------------ IOPCBrowseServerAddressSpace

        public int QueryOrganization(out int pNameSpaceType)
        {
            pNameSpaceType = OpcConst.OPC_NS_HIERARCHIAL;
            return HR.S_OK;
        }

        public int ChangeBrowsePosition(int dwBrowseDirection, string szString)
        {
            lock (_lock)
            {
                switch (dwBrowseDirection)
                {
                    case OpcConst.OPC_BROWSE_UP:
                        if (string.IsNullOrEmpty(_browsePosition)) return HR.E_FAIL;
                        _browsePosition = TagDatabase.Parent(_browsePosition);
                        return HR.S_OK;
                    case OpcConst.OPC_BROWSE_DOWN:
                    {
                        if (string.IsNullOrEmpty(szString)) return HR.E_INVALIDARG;
                        var target = TagDatabase.Combine(_browsePosition, szString);
                        if (!Db.IsBranch(target)) return HR.E_INVALIDARG;
                        _browsePosition = target;
                        return HR.S_OK;
                    }
                    case OpcConst.OPC_BROWSE_TO:
                    {
                        var target = szString ?? "";
                        if (target.Length > 0 && !Db.IsBranch(target))
                        {
                            // Some clients pass an item ID: move to its branch.
                            if (Db.Find(target) == null) return HR.E_INVALIDARG;
                            target = TagDatabase.Parent(target);
                        }
                        _browsePosition = target;
                        return HR.S_OK;
                    }
                    default:
                        return HR.E_INVALIDARG;
                }
            }
        }

        public int BrowseOPCItemIDs(int dwBrowseFilterType, string szFilterCriteria, short vtDataTypeFilter, int dwAccessRightsFilter, out IntPtr ppIEnumString)
        {
            ppIEnumString = IntPtr.Zero;
            string pos;
            lock (_lock) pos = _browsePosition;
            IEnumerable<string> names;
            switch (dwBrowseFilterType)
            {
                case OpcConst.OPC_BRANCH:
                    names = Db.ChildBranches(pos).Where(n => TagDatabase.MatchFilter(n, szFilterCriteria));
                    break;
                case OpcConst.OPC_LEAF:
                    names = Db.ChildLeaves(pos).Where(t => LeafMatches(t, szFilterCriteria, vtDataTypeFilter, dwAccessRightsFilter))
                        .Select(t => TagDatabase.LeafName(t.Name));
                    break;
                case OpcConst.OPC_FLAT:
                    names = Db.Descendants(pos).Where(t => LeafMatches(t, szFilterCriteria, vtDataTypeFilter, dwAccessRightsFilter))
                        .Select(t => t.Name);
                    break;
                default:
                    return HR.E_INVALIDARG;
            }
            ppIEnumString = EnumString.Create(names.ToList(), out var count);
            return count == 0 ? HR.S_FALSE : HR.S_OK;
        }

        private static bool LeafMatches(Tag t, string filter, short vt, int access)
        {
            if (!TagDatabase.MatchFilter(TagDatabase.LeafName(t.Name), filter) && !TagDatabase.MatchFilter(t.Name, filter)) return false;
            if (vt != VT.EMPTY && vt != t.CanonicalVt) return false;
            if ((access & OpcConst.OPC_WRITEABLE) != 0 && !t.Writable) return false;
            return true;
        }

        public int GetItemID(string szItemDataID, out IntPtr szItemID)
        {
            szItemID = IntPtr.Zero;
            string pos;
            lock (_lock) pos = _browsePosition;
            var name = szItemDataID ?? "";
            string full;
            if (name.Length == 0) full = pos;
            else if (Db.Find(name) != null || (Db.IsBranch(name) && !Db.IsBranch(TagDatabase.Combine(pos, name)) && Db.Find(TagDatabase.Combine(pos, name)) == null))
                full = name; // already fully qualified
            else full = TagDatabase.Combine(pos, name);
            if (Db.Find(full) == null && !Db.IsBranch(full)) return HR.E_INVALIDARG;
            szItemID = ComMem.AllocString(full);
            return HR.S_OK;
        }

        public int BrowseAccessPaths(string szItemID, out IntPtr ppIEnumString)
        {
            ppIEnumString = IntPtr.Zero;
            return HR.E_NOTIMPL;
        }

        // ------------------------------------------------------------------ IOPCItemProperties

        private static readonly (int Id, string Desc, short Vt)[] Properties =
        {
            (1, "Item Canonical DataType", VT.I2),
            (2, "Item Value", VT.VARIANT),
            (3, "Item Quality", VT.I2),
            (4, "Item Timestamp", VT.DATE),
            (5, "Item Access Rights", VT.I4),
            (6, "Server Scan Rate", VT.R4),
            (7, "Item EU Type", VT.I4),
            (100, "EU Units", VT.BSTR),
            (101, "Item Description", VT.BSTR),
            (102, "High EU", VT.R8),
            (103, "Low EU", VT.R8),
        };

        private static IEnumerable<(int Id, string Desc, short Vt)> PropertiesOf(Tag t) =>
            Properties.Where(p => (p.Id != 100 || !string.IsNullOrEmpty(t.Unit))
                                  && (p.Id != 101 || !string.IsNullOrEmpty(t.Description))
                                  && ((p.Id != 102 && p.Id != 103) || t.HasRange));

        public int QueryAvailableProperties(string szItemID, out int pdwCount, out IntPtr ppPropertyIDs, out IntPtr ppDescriptions, out IntPtr ppvtDataTypes)
        {
            pdwCount = 0; ppPropertyIDs = ppDescriptions = ppvtDataTypes = IntPtr.Zero;
            var t = Db.Find(szItemID);
            if (t == null) return string.IsNullOrEmpty(szItemID) ? HR.OPC_E_INVALIDITEMID : HR.OPC_E_UNKNOWNITEMID;
            var props = PropertiesOf(t).ToList();
            pdwCount = props.Count;
            ppPropertyIDs = ComMem.AllocInts(props.Select(p => p.Id).ToList());
            ppDescriptions = ComMem.AllocStrings(props.Select(p => p.Desc).ToList());
            ppvtDataTypes = ComMem.AllocShorts(props.Select(p => p.Vt).ToList());
            return HR.S_OK;
        }

        public int GetItemProperties(string szItemID, int dwCount, IntPtr pdwPropertyIDs, out IntPtr ppvData, out IntPtr ppErrors)
        {
            ppvData = ppErrors = IntPtr.Zero;
            var t = Db.Find(szItemID);
            if (t == null) return string.IsNullOrEmpty(szItemID) ? HR.OPC_E_INVALIDITEMID : HR.OPC_E_UNKNOWNITEMID;
            if (dwCount <= 0) return HR.E_INVALIDARG;
            var ids = ComMem.ReadInts(pdwPropertyIDs, dwCount);
            var available = new HashSet<int>(PropertiesOf(t).Select(p => p.Id));
            var values = new object[dwCount];
            var errors = new int[dwCount];
            var now = DateTime.UtcNow;
            for (var i = 0; i < dwCount; i++)
            {
                if (!available.Contains(ids[i])) { errors[i] = HR.OPC_E_INVALID_PID; continue; }
                switch (ids[i])
                {
                    case 1: values[i] = t.CanonicalVt; break;
                    case 2: values[i] = t.CurrentValue(now, Db.UpdateMs, out _); break;
                    case 3: values[i] = OpcConst.QUALITY_GOOD; break;
                    case 4: t.CurrentValue(now, Db.UpdateMs, out var ts); values[i] = ts.ToLocalTime(); break;
                    case 5: values[i] = OpcConst.OPC_READABLE | (t.Writable ? OpcConst.OPC_WRITEABLE : 0); break;
                    case 6: values[i] = (float)DaGroup.MinUpdateRate; break;
                    case 7: values[i] = t.HasRange && t.IsAnalog ? 1 : 0; break;
                    case 100: values[i] = t.Unit; break;
                    case 101: values[i] = t.Description; break;
                    case 102: values[i] = t.Max ?? 0.0; break;
                    case 103: values[i] = t.Min ?? 0.0; break;
                }
            }
            ppvData = ComMem.AllocVariants(values);
            ppErrors = ComMem.AllocInts(errors);
            return errors.Any(e => e < 0) ? HR.S_FALSE : HR.S_OK;
        }

        public int LookupItemIDs(string szItemID, int dwCount, IntPtr pdwPropertyIDs, out IntPtr ppszNewItemIDs, out IntPtr ppErrors)
        {
            ppszNewItemIDs = ppErrors = IntPtr.Zero;
            var t = Db.Find(szItemID);
            if (t == null) return string.IsNullOrEmpty(szItemID) ? HR.OPC_E_INVALIDITEMID : HR.OPC_E_UNKNOWNITEMID;
            if (dwCount <= 0) return HR.E_INVALIDARG;
            // Properties are not exposed as separate items.
            ppszNewItemIDs = ComMem.AllocStrings(new string[dwCount]);
            ppErrors = ComMem.AllocInts(Enumerable.Repeat(HR.OPC_E_INVALID_PID, dwCount).ToList());
            return HR.S_FALSE;
        }

        // ------------------------------------------------------------------ helpers

        private static float ReadFloat(IntPtr p) => BitConverter.ToSingle(BitConverter.GetBytes(Marshal.ReadInt32(p)), 0);

        internal static int Fail(string op, Exception ex)
        {
            Log.Error(op + " failed: " + ex);
            return HR.E_FAIL;
        }

        ~DaServer()
        {
            try
            {
                List<DaGroup> groups;
                lock (_lock) { groups = _groups.Values.ToList(); _groups.Clear(); }
                foreach (var g in groups) g.Dispose();
            }
            catch { /* finalizer */ }
        }
    }
}
