using System;
using FILETIME = System.Runtime.InteropServices.ComTypes.FILETIME;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using OpcClassic.Common.Interop;
using OpcHdaEmulator;

namespace OpcClassic.Tests
{
    internal static class HdaTests
    {
        private static IntPtr Time(string s) => Time(s, DateTime.MinValue);

        private static IntPtr Time(string s, DateTime utc)
        {
            var p = Marshal.AllocCoTaskMem(Marshal.SizeOf(typeof(OPCHDA_TIME)));
            Marshal.StructureToPtr(new OPCHDA_TIME
            {
                bString = s != null ? 1 : 0,
                szTime = s != null ? Marshal.StringToCoTaskMemUni(s) : IntPtr.Zero,
                ftTime = ComMem.ToFILETIME(utc),
            }, p, false);
            return p;
        }

        private static DateTime Resolved(IntPtr p) =>
            ComMem.FromFileTime(ComMem.FromFILETIME(((OPCHDA_TIME)Marshal.PtrToStructure(p, typeof(OPCHDA_TIME))).ftTime));

        private sealed class Item
        {
            public int Client, Aggregate;
            public DateTime[] Times;
            public int[] Qualities;
            public object[] Values;
        }

        private static Item[] ReadItems(IntPtr p, int n)
        {
            var size = Marshal.SizeOf(typeof(OPCHDA_ITEM));
            var list = new Item[n];
            for (var i = 0; i < n; i++)
            {
                var it = (OPCHDA_ITEM)Marshal.PtrToStructure(p + i * size, typeof(OPCHDA_ITEM));
                list[i] = new Item
                {
                    Client = it.hClient,
                    Aggregate = it.haAggregate,
                    Times = ComMem.ReadInt64s(it.pftTimeStamps, it.dwCount).Select(ComMem.FromFileTime).ToArray(),
                    Qualities = ComMem.ReadInts(it.pdwQualities, it.dwCount),
                    Values = ComMem.ReadVariants(it.pvDataValues, it.dwCount),
                };
            }
            return list;
        }

        private static List<string> Drain(IntPtr enumPtr)
        {
            var e = (IEnumStringRaw)Marshal.GetObjectForIUnknown(enumPtr);
            Marshal.Release(enumPtr);
            var list = new List<string>();
            var buf = Marshal.AllocCoTaskMem(IntPtr.Size * 16);
            var fetched = Marshal.AllocCoTaskMem(4);
            while (true)
            {
                e.Next(16, buf, fetched);
                var n = Marshal.ReadInt32(fetched);
                list.AddRange(ComMem.ReadStrings(buf, n));
                if (n < 16) break;
            }
            return list;
        }

        public static void Run()
        {
            var db = TestConfig.Db();
            var now = new DateTime(2026, 6, 15, 10, 30, 5, DateTimeKind.Utc);
            var server = new HdaServer(db) { Clock = () => now };
            IOPCHDA_Server srv = server;
            IOPCHDA_SyncRead read = server;
            int[] handles = null;

            T.Run("HDA server info", () =>
            {
                T.Hr(HR.S_OK, srv.GetHistorianStatus(out var status, out var pNow, out var pStart, out var major, out _, out _, out var max, out var pStatus, out var pVendor), "GetHistorianStatus");
                T.Eq(OpcConst.OPCHDA_UP, status, "status up");
                T.Eq(now, ComMem.FromFileTime(Marshal.ReadInt64(pNow)), "current time");
                T.Eq(HdaHistory.MaxReturnValues, max, "max return values");
                T.Check(ComMem.TakeString(pVendor).Contains("HDA"), "vendor");
                ComMem.Free(pNow); ComMem.Free(pStart); ComMem.Free(pStatus);

                T.Hr(HR.S_OK, srv.GetAggregates(out var n, out var pIds, out var pNames, out var pDescs), "GetAggregates");
                var ids = ComMem.ReadInts(pIds, n);
                T.Check(ids.Contains(OpcConst.OPCHDA_AVERAGE) && ids.Contains(OpcConst.OPCHDA_MAXIMUM) && ids.Contains(OpcConst.OPCHDA_INTERPOLATIVE), $"aggregates listed ({n})");
                T.Hr(HR.S_OK, srv.GetItemAttributes(out var na, out var pAttr, out _, out _, out _), "GetItemAttributes");
                T.Check(ComMem.ReadInts(pAttr, na).Contains(OpcConst.OPCHDA_ITEMID), "ITEMID attribute");
            });

            T.Run("HDA browse", () =>
            {
                var dummy = ComMem.AllocInts(new[] { 0 });
                T.Hr(HR.S_OK, srv.CreateBrowse(0, dummy, dummy, IntPtr.Zero, out var pBrowser, out _), "CreateBrowse");
                var b = (IOPCHDA_Browser)Marshal.GetObjectForIUnknown(pBrowser);
                T.Hr(HR.S_OK, b.GetEnum(OpcConst.OPCHDA_BRANCH, out var e1), "branches");
                T.Eq("Plant", string.Join(",", Drain(e1)), "root branch");
                T.Hr(HR.S_OK, b.ChangeBrowsePosition(OpcConst.OPCHDA_BROWSE_DOWN, "Plant"), "down");
                T.Hr(HR.S_OK, b.ChangeBrowsePosition(OpcConst.OPCHDA_BROWSE_DOWN, "Pump1"), "down");
                T.Hr(HR.S_OK, b.GetEnum(OpcConst.OPCHDA_LEAF, out var e2), "leaves");
                T.Eq("Counter,Running,Speed", string.Join(",", Drain(e2)), "Pump1 leaves");
                T.Hr(HR.S_OK, b.GetItemID("Speed", out var pId), "GetItemID");
                T.Eq("Plant.Pump1.Speed", ComMem.TakeString(pId), "item id");
                T.Hr(HR.S_OK, b.GetBranchPosition(out var pPos), "GetBranchPosition");
                T.Eq("Plant.Pump1", ComMem.TakeString(pPos), "branch position");
                T.Hr(HR.S_OK, b.ChangeBrowsePosition(OpcConst.OPCHDA_BROWSE_DIRECT, ""), "direct to root");
                T.Hr(HR.S_OK, b.GetEnum(OpcConst.OPCHDA_FLAT, out var e3), "flat");
                T.Eq(8, Drain(e3).Count, "flat count");

                // Filtered browse: ITEMID like "*Tank*"
                var attr = ComMem.AllocInts(new[] { OpcConst.OPCHDA_ITEMID });
                var op = ComMem.AllocInts(new[] { OpcConst.OPCHDA_EQUAL });
                var val = ComMem.AllocVariants(new object[] { "*Tank*" });
                T.Hr(HR.S_OK, srv.CreateBrowse(1, attr, op, val, out var pB2, out var pErr), "CreateBrowse with filter");
                var b2 = (IOPCHDA_Browser)Marshal.GetObjectForIUnknown(pB2);
                T.Hr(HR.S_OK, b2.GetEnum(OpcConst.OPCHDA_ITEMS, out var e4), "items");
                T.Eq("Plant.Tank1.Level,Plant.Tank1.Setpoint", string.Join(",", Drain(e4)), "filtered items");
            });

            T.Run("HDA item handles", () =>
            {
                var ids = ComMem.AllocStrings(new[] { "Plant.Tank1.Level", "Plant.Pump1.Running", "Nope", "Plant.Pump1.Speed" });
                var clients = ComMem.AllocInts(new[] { 11, 12, 13, 14 });
                T.Hr(HR.S_FALSE, srv.GetItemHandles(4, ids, clients, out var pH, out var pE), "GetItemHandles with unknown item");
                handles = ComMem.ReadInts(pH, 4);
                T.Hr(HR.OPC_E_UNKNOWNITEMID, ComMem.ReadInts(pE, 4)[2], "unknown item error");
                T.Hr(HR.S_FALSE, srv.ValidateItemIDs(4, ids, out var pV), "ValidateItemIDs");
            });

            T.Run("HDA ReadRaw", () =>
            {
                var h = ComMem.AllocInts(new[] { handles[0], handles[1] });
                var start = Time("NOW-1H");
                var end = Time("NOW");
                T.Hr(HR.S_OK, read.ReadRaw(start, end, 0, 0, 2, h, out var pItems, out var pErr), "ReadRaw last hour");
                T.Eq(now.AddHours(-1), Resolved(start), "start time resolved and written back");
                T.Eq(now, Resolved(end), "end time resolved");
                var items = ReadItems(pItems, 2);
                T.Eq(360, items[0].Times.Length, "360 values at 10 s");
                T.Eq(11, items[0].Client, "client handle");
                T.Check(items[0].Qualities.All(q => q == (OpcConst.OPCHDA_RAW | OpcConst.QUALITY_GOOD)), "raw good quality");
                T.Check(items[0].Times.Zip(items[0].Times.Skip(1), (a, b) => b - a).All(d => d == TimeSpan.FromSeconds(10)), "ascending 10 s grid");
                T.Check(items[0].Values.All(v => v is float f && f >= 0 && f <= 100), "values in range");
                T.Check(items[1].Values.All(v => v is bool), "bool history");
                T.Eq(db.Find("Plant.Tank1.Level").SimValueAt(items[0].Times[5]), items[0].Values[5], "history matches the DA signal");

                T.Hr(HR.S_OK, read.ReadRaw(Time("NOW-1H"), Time("NOW"), 10, 0, 1, h, out var pLimited, out var pLimErr), "ReadRaw limited");
                T.Hr(HR.OPC_S_MOREDATA, ComMem.ReadInts(pLimErr, 1)[0], "OPC_S_MOREDATA");
                T.Eq(10, ReadItems(pLimited, 1)[0].Times.Length, "10 values");

                T.Hr(HR.S_OK, read.ReadRaw(Time("NOW"), Time("NOW-10M"), 0, 0, 1, h, out var pRev, out _), "ReadRaw reverse");
                var rev = ReadItems(pRev, 1)[0];
                T.Check(rev.Times.Length >= 59 && rev.Times.Zip(rev.Times.Skip(1), (a, b) => a > b).All(x => x), $"descending order ({rev.Times.Length})");

                T.Hr(HR.S_OK, read.ReadRaw(Time(null, now.AddMinutes(-5).AddSeconds(3)), Time(null, now.AddMinutes(-4).AddSeconds(3)), 0, 1, 1, h, out var pBound, out _), "ReadRaw with bounds");
                var bound = ReadItems(pBound, 1)[0];
                T.Eq(8, bound.Times.Length, "6 values + 2 bounds");
                T.Check(bound.Times[0] < now.AddMinutes(-5).AddSeconds(3), "lower bound before start");

                T.Hr(HR.S_OK, read.ReadRaw(Time("NOW+1H"), Time("NOW+2H"), 0, 0, 1, h, out var pFuture, out var pFutErr), "ReadRaw in the future");
                T.Hr(HR.OPC_S_NODATA, ComMem.ReadInts(pFutErr, 1)[0], "OPC_S_NODATA");
                T.Hr(HR.E_INVALIDARG, read.ReadRaw(Time("garbage"), Time("NOW"), 0, 0, 1, h, out _, out _), "invalid time string");
            });

            T.Run("HDA ReadProcessed", () =>
            {
                var h = ComMem.AllocInts(new[] { handles[0], handles[0], handles[0], handles[3], handles[0] });
                var aggs = ComMem.AllocInts(new[] { OpcConst.OPCHDA_AVERAGE, OpcConst.OPCHDA_MAXIMUM, OpcConst.OPCHDA_COUNT, OpcConst.OPCHDA_INTERPOLATIVE, 999 });
                var interval = new FILETIME { dwLowDateTime = unchecked((int)(TimeSpan.FromMinutes(10).Ticks & 0xFFFFFFFF)), dwHighDateTime = (int)(TimeSpan.FromMinutes(10).Ticks >> 32) };
                T.Hr(HR.S_FALSE, read.ReadProcessed(Time("NOW-1H"), Time("NOW"), interval, 5, h, aggs, out var pItems, out var pErr), "ReadProcessed (one bad aggregate)");
                var errs = ComMem.ReadInts(pErr, 5);
                T.Hr(HR.OPC_E_INVALIDAGGREGATE, errs[4], "invalid aggregate");
                var items = ReadItems(pItems, 5);
                T.Eq(6, items[0].Times.Length, "6 intervals of 10 minutes");
                T.Check(items[0].Values.All(v => v is double d && d >= 0 && d <= 100), "averages in range");
                T.Check(items[1].Values.Zip(items[0].Values, (mx, av) => (double)mx >= (double)av).All(x => x), "max >= average");
                T.Check(items[2].Values.All(v => Convert.ToInt32(v) == 60), "60 raw values per 10 minutes");
                T.Eq(OpcConst.OPCHDA_AVERAGE, items[0].Aggregate, "aggregate echoed");
                T.Check((items[0].Qualities[0] & OpcConst.OPCHDA_CALCULATED) != 0, "calculated quality");
                T.Check(items[3].Values.All(v => v is short), "interpolative keeps the int16 type");
                T.Eq(now.AddHours(-1).AddMinutes(10), items[0].Times[1], "interval timestamps");
            });

            T.Run("HDA ReadAtTime / ReadAttribute / ReadModified", () =>
            {
                var h = ComMem.AllocInts(new[] { handles[0] });
                var grid = now.AddMinutes(-30).AddSeconds(-5); // 10:00:00, on the 10 s grid
                var times = new[] { grid, grid.AddSeconds(5), now.AddMinutes(5) };
                var pt = ComMem.AllocFileTimes(times);
                T.Hr(HR.S_OK, read.ReadAtTime(3, pt, 1, h, out var pItems, out _), "ReadAtTime");
                var it = ReadItems(pItems, 1)[0];
                T.Eq(OpcConst.OPCHDA_RAW | OpcConst.QUALITY_GOOD, it.Qualities[0], "on grid = raw");
                T.Eq(OpcConst.OPCHDA_INTERPOLATED | OpcConst.QUALITY_GOOD, it.Qualities[1], "between = interpolated");
                T.Eq(OpcConst.OPCHDA_NODATA, it.Qualities[2], "future = no data");
                var a = (float)it.Values[0];
                var b = (float)db.Find("Plant.Tank1.Level").SimValueAt(grid.AddSeconds(10));
                var mid = (float)it.Values[1];
                T.Check(Math.Abs(mid - (a + b) / 2) < 0.01, "linear interpolation");

                var attrs = ComMem.AllocInts(new[] { OpcConst.OPCHDA_ENG_UNITS, OpcConst.OPCHDA_NORMAL_MAXIMUM, 77 });
                T.Hr(HR.S_FALSE, read.ReadAttribute(Time("NOW-1H"), Time(null), handles[0], 3, attrs, out var pAttr, out var pAErr), "ReadAttribute");
                var size = Marshal.SizeOf(typeof(OPCHDA_ATTRIBUTE));
                var units = (OPCHDA_ATTRIBUTE)Marshal.PtrToStructure(pAttr, typeof(OPCHDA_ATTRIBUTE));
                T.Eq((object)"%", ComMem.ReadVariants(units.vAttributeValues, units.dwNumValues)[0], "eng units attribute");
                T.Hr(HR.OPC_E_INVALIDATTRID, ComMem.ReadInts(pAErr, 3)[2], "unknown attribute");

                T.Hr(HR.S_OK, read.ReadModified(Time("NOW-1H"), Time("NOW"), 0, 1, h, out _, out var pMErr), "ReadModified");
                T.Hr(HR.OPC_S_NODATA, ComMem.ReadInts(pMErr, 1)[0], "no modified data");
            });
        }
    }
}
