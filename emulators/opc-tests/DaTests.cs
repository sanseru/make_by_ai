using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Threading;
using OpcClassic.Common.Interop;
using OpcDaEmulator;

namespace OpcClassic.Tests
{
    /// <summary>Client sink, decodes the callback arrays exactly as a native client would.</summary>
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class TestDataCallback : IOPCDataCallback
    {
        public readonly List<(int Client, object Value, short Quality)> Changes = new List<(int, object, short)>();
        public readonly List<(int Client, object Value, short Quality)> Reads = new List<(int, object, short)>();
        public readonly List<(int Client, int Error)> Writes = new List<(int, int)>();
        public int DataChangeCalls, LastTransaction, GroupHandle;

        private static List<(int, object, short)> Decode(int n, IntPtr clients, IntPtr values, IntPtr qualities)
        {
            var c = ComMem.ReadInts(clients, n);
            var v = ComMem.ReadVariants(values, n);
            var q = ComMem.ReadShorts(qualities, n);
            return Enumerable.Range(0, n).Select(i => (c[i], v[i], q[i])).ToList();
        }

        public int OnDataChange(int dwTransid, int hGroup, int hrMasterquality, int hrMastererror, int dwCount, IntPtr phClientItems,
            IntPtr pvValues, IntPtr pwQualities, IntPtr pftTimeStamps, IntPtr pErrors)
        {
            lock (this)
            {
                DataChangeCalls++;
                LastTransaction = dwTransid;
                GroupHandle = hGroup;
                Changes.AddRange(Decode(dwCount, phClientItems, pvValues, pwQualities));
            }
            return HR.S_OK;
        }

        public int OnReadComplete(int dwTransid, int hGroup, int hrMasterquality, int hrMastererror, int dwCount, IntPtr phClientItems,
            IntPtr pvValues, IntPtr pwQualities, IntPtr pftTimeStamps, IntPtr pErrors)
        {
            lock (this) { LastTransaction = dwTransid; Reads.AddRange(Decode(dwCount, phClientItems, pvValues, pwQualities)); }
            return HR.S_OK;
        }

        public int OnWriteComplete(int dwTransid, int hGroup, int hrMastererr, int dwCount, IntPtr pClienthandles, IntPtr pErrors)
        {
            var c = ComMem.ReadInts(pClienthandles, dwCount);
            var e = ComMem.ReadInts(pErrors, dwCount);
            lock (this) { LastTransaction = dwTransid; Writes.AddRange(c.Zip(e, (a, b) => (a, b))); }
            return HR.S_OK;
        }

        public int OnCancelComplete(int dwTransid, int hGroup) => HR.S_OK;
    }

    internal static class DaTests
    {
        private static IntPtr ItemDefs(params (string Id, int Client, short Vt)[] defs)
        {
            var size = Marshal.SizeOf(typeof(OPCITEMDEF));
            var p = Marshal.AllocCoTaskMem(size * defs.Length);
            for (var i = 0; i < defs.Length; i++)
            {
                Marshal.StructureToPtr(new OPCITEMDEF
                {
                    szAccessPath = Marshal.StringToCoTaskMemUni(""),
                    szItemID = Marshal.StringToCoTaskMemUni(defs[i].Id),
                    bActive = 1,
                    hClient = defs[i].Client,
                    vtRequestedDataType = defs[i].Vt,
                }, p + i * size, false);
            }
            return p;
        }

        private static List<string> Drain(IntPtr enumPtr)
        {
            var e = (IEnumStringRaw)Marshal.GetObjectForIUnknown(enumPtr);
            Marshal.Release(enumPtr);
            var list = new List<string>();
            var buf = Marshal.AllocCoTaskMem(IntPtr.Size * 4);
            var fetched = Marshal.AllocCoTaskMem(4);
            while (true)
            {
                e.Next(4, buf, fetched);
                var n = Marshal.ReadInt32(fetched);
                list.AddRange(ComMem.ReadStrings(buf, n));
                for (var i = 0; i < n; i++) ComMem.Free(Marshal.ReadIntPtr(buf, i * IntPtr.Size));
                if (n < 4) break;
            }
            Marshal.FreeCoTaskMem(buf);
            Marshal.FreeCoTaskMem(fetched);
            return list;
        }

        private static (object Value, short Quality, long Ts) ReadState(IntPtr states, int index)
        {
            var p = states + index * OpcItemState.Size;
            return (ComMem.ReadVariant(p + OpcItemState.OffsetValue), Marshal.ReadInt16(p, OpcItemState.OffsetQuality),
                Marshal.ReadInt64(p, OpcItemState.OffsetTimestamp));
        }

        public static void Run()
        {
            var db = TestConfig.Db();
            var server = new DaServer(db);
            IOPCServer srv = server;

            T.Run("DA server status", () =>
            {
                T.Hr(HR.S_OK, srv.GetStatus(out var pStatus), "GetStatus");
                var st = (OPCSERVERSTATUS)Marshal.PtrToStructure(pStatus, typeof(OPCSERVERSTATUS));
                T.Eq(OpcConst.OPC_STATUS_RUNNING, st.dwServerState, "state running");
                T.Check(ComMem.TakeString(st.szVendorInfo)?.Contains("OPC DA") == true, "vendor info");
                ComMem.Free(pStatus);
                T.Hr(HR.S_OK, ((IOPCCommon)server).SetClientName("tests"), "SetClientName");
                T.Hr(HR.S_OK, srv.GetErrorString(HR.OPC_E_UNKNOWNITEMID, 0x409, out var pErr), "GetErrorString");
                T.Check(ComMem.TakeString(pErr).Contains("not defined"), "error text");
            });

            T.Run("DA browse", () =>
            {
                IOPCBrowseServerAddressSpace b = server;
                T.Hr(HR.S_OK, b.QueryOrganization(out var org), "QueryOrganization");
                T.Eq(OpcConst.OPC_NS_HIERARCHIAL, org, "hierarchical");
                T.Hr(HR.S_OK, b.BrowseOPCItemIDs(OpcConst.OPC_BRANCH, "", VT.EMPTY, 0, out var e1), "browse branches");
                T.Eq("Plant", string.Join(",", Drain(e1)), "root branches");
                T.Hr(HR.S_OK, b.ChangeBrowsePosition(OpcConst.OPC_BROWSE_DOWN, "Plant"), "down Plant");
                T.Hr(HR.S_OK, b.ChangeBrowsePosition(OpcConst.OPC_BROWSE_DOWN, "Tank1"), "down Tank1");
                T.Hr(HR.S_OK, b.BrowseOPCItemIDs(OpcConst.OPC_LEAF, "", VT.EMPTY, 0, out var e2), "browse leaves");
                T.Eq("Level,Setpoint", string.Join(",", Drain(e2)), "Tank1 leaves");
                T.Hr(HR.S_OK, b.GetItemID("Level", out var pId), "GetItemID");
                T.Eq("Plant.Tank1.Level", ComMem.TakeString(pId), "fully qualified id");
                T.Hr(HR.S_OK, b.BrowseOPCItemIDs(OpcConst.OPC_LEAF, "", VT.EMPTY, OpcConst.OPC_WRITEABLE, out var e3), "writable filter");
                T.Eq("Setpoint", string.Join(",", Drain(e3)), "writable leaves");
                T.Hr(HR.S_OK, b.ChangeBrowsePosition(OpcConst.OPC_BROWSE_UP, ""), "up");
                T.Hr(HR.S_OK, b.ChangeBrowsePosition(OpcConst.OPC_BROWSE_TO, ""), "to root");
                T.Hr(HR.E_FAIL, b.ChangeBrowsePosition(OpcConst.OPC_BROWSE_UP, ""), "up at root fails");
                T.Hr(HR.E_INVALIDARG, b.ChangeBrowsePosition(OpcConst.OPC_BROWSE_DOWN, "Nope"), "down to unknown fails");
                T.Hr(HR.S_OK, b.BrowseOPCItemIDs(OpcConst.OPC_FLAT, "", VT.EMPTY, 0, out var e4), "flat");
                T.Eq(8, Drain(e4).Count, "flat count");
                T.Hr(HR.S_FALSE, b.BrowseOPCItemIDs(OpcConst.OPC_LEAF, "zzz*", VT.EMPTY, 0, out var e5), "empty result is S_FALSE");
                T.Eq(0, Drain(e5).Count, "empty enumerator");
            });

            T.Run("DA item properties", () =>
            {
                IOPCItemProperties p = server;
                T.Hr(HR.S_OK, p.QueryAvailableProperties("Plant.Tank1.Level", out var n, out var pIds, out var pDesc, out var pVt), "QueryAvailableProperties");
                var ids = ComMem.ReadInts(pIds, n);
                T.Check(ids.Contains(1) && ids.Contains(2) && ids.Contains(100) && ids.Contains(102), "standard properties present");
                ComMem.Free(pIds); ComMem.FreeStrings(pDesc, n); ComMem.Free(pVt);
                var req = ComMem.AllocInts(new[] { 1, 100, 102, 999 });
                T.Hr(HR.S_FALSE, p.GetItemProperties("Plant.Tank1.Level", 4, req, out var pData, out var pErrs), "GetItemProperties (one bad id)");
                var vals = ComMem.ReadVariants(pData, 4);
                var errs = ComMem.ReadInts(pErrs, 4);
                T.Eq((object)VT.R4, vals[0], "canonical type property");
                T.Eq((object)"%", vals[1], "EU units");
                T.Eq((object)100.0, vals[2], "high EU");
                T.Hr(HR.OPC_E_INVALID_PID, errs[3], "unknown property id");
                ComMem.FreeVariants(pData, 4); ComMem.Free(pErrs); ComMem.Free(req);
                T.Hr(HR.OPC_E_UNKNOWNITEMID, p.QueryAvailableProperties("Nope", out _, out _, out _, out _), "unknown item");
            });

            T.Run("DA group, items and sync I/O", () =>
            {
                var iid = typeof(IOPCItemMgt).GUID;
                var deadband = Marshal.AllocCoTaskMem(4);
                Marshal.WriteInt32(deadband, 0);
                T.Hr(HR.OPC_S_UNSUPPORTEDRATE, srv.AddGroup("G1", 1, 10, 77, IntPtr.Zero, deadband, 0x409, out var hGroup, out var rate, ref iid, out var pUnk),
                    "AddGroup with too-fast rate is revised");
                T.Eq(DaGroup.MinUpdateRate, rate, "revised rate");
                T.Hr(HR.OPC_E_DUPLICATENAME, srv.AddGroup("G1", 1, 1000, 1, IntPtr.Zero, IntPtr.Zero, 0, out _, out _, ref iid, out _), "duplicate name");
                var group = (DaGroup)Marshal.GetObjectForIUnknown(pUnk);
                Marshal.Release(pUnk);
                IOPCItemMgt items = group;

                var defs = ItemDefs(("Plant.Tank1.Level", 1, VT.EMPTY), ("Plant.Tank1.Setpoint", 2, VT.EMPTY), ("Plant.Nope", 3, VT.EMPTY),
                    ("Plant.Pump1.Speed", 4, VT.BSTR), ("Plant.Line1.Mode", 5, VT.EMPTY));
                T.Hr(HR.S_FALSE, items.AddItems(5, defs, out var pResults, out var pErrors), "AddItems with one unknown item");
                var errors = ComMem.ReadInts(pErrors, 5);
                T.Hr(HR.OPC_E_UNKNOWNITEMID, errors[2], "unknown item error");
                var rsize = Marshal.SizeOf(typeof(OPCITEMRESULT));
                var results = Enumerable.Range(0, 5).Select(i => (OPCITEMRESULT)Marshal.PtrToStructure(pResults + i * rsize, typeof(OPCITEMRESULT))).ToArray();
                T.Eq(VT.R4, results[0].vtCanonicalDataType, "canonical type in result");
                T.Eq(OpcConst.OPC_READABLE | OpcConst.OPC_WRITEABLE, results[1].dwAccessRights, "writable access rights");
                T.Eq(OpcConst.OPC_READABLE, results[0].dwAccessRights, "read-only access rights");
                var handles = new[] { results[0].hServer, results[1].hServer, results[3].hServer, results[4].hServer };
                var pHandles = ComMem.AllocInts(handles);

                IOPCSyncIO sync = group;
                T.Hr(HR.S_OK, sync.Read(OpcConst.OPC_DS_DEVICE, 4, pHandles, out var pStates, out var pReadErr), "SyncIO.Read device");
                var s0 = ReadState(pStates, 0);
                var s1 = ReadState(pStates, 1);
                var s2 = ReadState(pStates, 2);
                T.Check(s0.Value is float f && f >= 0 && f <= 100, $"Level is a float in range ({s0.Value})");
                T.Eq(OpcConst.QUALITY_GOOD, s0.Quality, "quality good");
                T.Check(s0.Ts > 0, "timestamp set");
                T.Eq((object)42.5f, s1.Value, "Setpoint initial value");
                T.Check(s2.Value is string, $"requested VT_BSTR returns string ({s2.Value?.GetType().Name})");
                T.Eq(1, Marshal.ReadInt32(pStates, 0 * OpcItemState.Size), "client handle in OPCITEMSTATE");
                ComMem.Free(pReadErr);

                var pVals = ComMem.AllocVariants(new object[] { 1.0f, 60.25, "7", 2 });
                T.Hr(HR.S_FALSE, sync.Write(4, pHandles, pVals, out var pWriteErr), "SyncIO.Write (read-only item fails)");
                var werr = ComMem.ReadInts(pWriteErr, 4);
                T.Hr(HR.OPC_E_BADRIGHTS, werr[0], "write to read-only");
                T.Hr(HR.S_OK, werr[1], "write to writable float");
                T.Hr(HR.S_OK, werr[3], "write to writable int32");
                T.Hr(HR.S_OK, sync.Read(OpcConst.OPC_DS_DEVICE, 4, pHandles, out var pStates2, out _), "read back");
                T.Eq((object)60.25f, ReadState(pStates2, 1).Value, "written value read back");
                T.Eq((object)2, ReadState(pStates2, 3).Value, "written int read back");

                var pTypes = ComMem.AllocShorts(new short[] { VT.R8 });
                T.Hr(HR.S_OK, items.SetDatatypes(1, pHandles, pTypes, out _), "SetDatatypes R8");
                T.Hr(HR.S_OK, sync.Read(OpcConst.OPC_DS_CACHE, 1, pHandles, out var pStates3, out _), "cache read");
                T.Check(ReadState(pStates3, 0).Value is double, "value converted to double");

                var bad = ComMem.AllocInts(new[] { 9999 });
                T.Hr(HR.S_FALSE, sync.Read(OpcConst.OPC_DS_CACHE, 1, bad, out _, out var pBadErr), "read invalid handle");
                T.Hr(HR.OPC_E_INVALIDHANDLE, ComMem.ReadInts(pBadErr, 1)[0], "OPC_E_INVALIDHANDLE");

                T.Hr(HR.S_OK, ((IOPCGroupStateMgt)group).GetState(out var r, out var act, out var pName, out _, out _, out _, out var hc, out var hs), "GetState");
                T.Eq("G1", ComMem.TakeString(pName), "group name");
                T.Eq(77, hc, "client group handle");
                T.Eq(hGroup, hs, "server group handle");

                // ---- subscription
                var sink = new TestDataCallback();
                ((IConnectionPointContainer)group).FindConnectionPoint(ref Iid<IOPCDataCallback>.Value, out var cp);
                cp.Advise(sink, out var cookie);
                var deadline = DateTime.UtcNow.AddSeconds(3);
                while (DateTime.UtcNow < deadline && sink.DataChangeCalls < 3) Thread.Sleep(50);
                T.Check(sink.DataChangeCalls >= 3, $"OnDataChange called repeatedly ({sink.DataChangeCalls} calls)");
                lock (sink)
                {
                    T.Check(sink.Changes.Any(c => c.Client == 2), "initial update contains every active item");
                    T.Check(sink.Changes.Where(c => c.Client == 1).Select(c => c.Value).Distinct().Count() > 1, "sine item keeps changing");
                    T.Eq(77, sink.GroupHandle, "callback carries client group handle");
                }

                // ---- async I/O
                IOPCAsyncIO2 async = group;
                T.Hr(HR.S_OK, async.Read(2, pHandles, 4242, out var cancel, out var pAErr), "AsyncIO2.Read");
                T.Hr(HR.S_OK, async.Refresh2(OpcConst.OPC_DS_DEVICE, 4343, out _), "Refresh2");
                var pW = ComMem.AllocVariants(new object[] { 1.0f, 12.0f });
                T.Hr(HR.S_OK, async.Write(2, pHandles, pW, 4444, out _, out var pAwErr), "AsyncIO2.Write (per-item rights reported in the callback)");
                deadline = DateTime.UtcNow.AddSeconds(3);
                while (DateTime.UtcNow < deadline && (sink.Reads.Count < 2 || sink.Writes.Count < 1)) Thread.Sleep(50);
                T.Eq(2, sink.Reads.Count, "OnReadComplete delivered both items");
                T.Check(sink.Writes.Any(w => w.Client == 2 && w.Error == HR.S_OK), "OnWriteComplete for writable item");

                cp.Unadvise(cookie);
                T.Hr(HR.CONNECT_E_NOCONNECTION, async.Refresh2(OpcConst.OPC_DS_DEVICE, 1, out _), "Refresh2 without callback");

                T.Hr(HR.S_OK, items.RemoveItems(1, pHandles, out _), "RemoveItems");
                T.Hr(HR.S_FALSE, sync.Read(OpcConst.OPC_DS_CACHE, 1, pHandles, out _, out _), "removed handle is invalid");
                T.Eq(1, server.GroupCount, "group count");
                T.Hr(HR.S_OK, srv.RemoveGroup(hGroup, 0), "RemoveGroup");
                T.Eq(0, server.GroupCount, "group removed");
            });
        }
    }

    internal static class Iid<TI>
    {
        public static Guid Value = typeof(TI).GUID;
    }
}
