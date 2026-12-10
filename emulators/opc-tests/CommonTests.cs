using System;
using System.Linq;
using OpcClassic.Common.Interop;
using OpcClassic.Common.Tags;
using OpcHdaEmulator;

namespace OpcClassic.Tests
{
    internal static class TestConfig
    {
        public const string Yaml = @"
settings:
  update_ms: 200
  hda_raw_interval_s: 10
tags:
  - name: Plant.Tank1.Level
    type: float
    unit: '%'
    description: Tank level
    sim: {kind: sine, min: 0, max: 100, period: 60}
  - name: Plant.Tank1.Setpoint
    type: float
    writable: true
    initial: 42.5
  - name: Plant.Pump1.Running
    type: bool
    sim: {kind: square, period: 20}
  - name: Plant.Pump1.Speed
    type: int16
    sim: {kind: ramp, min: 0, max: 1500, period: 30}
  - name: Plant.Pump1.Counter
    type: uint32
    sim: {kind: counter, step: 1, period: 1}
  - name: Plant.Line1.Pressure
    type: double
    sim: {kind: random, min: 2, max: 6, step: 0.1}
  - name: Plant.Line1.Mode
    type: int32
    writable: true
    initial: 1
    addr: {modbus: {table: holding, address: 10}}
    unknown_key: ignored
  - name: Root
    type: string
    initial: hello
";

        public static TagDatabase Db() => TagDatabase.FromYaml(Yaml);
    }

    internal static class CommonTests
    {
        public static void Run()
        {
            T.Run("Tag configuration", () =>
            {
                var db = TestConfig.Db();
                T.Eq(8, db.Tags.Count, "tag count");
                T.Eq(200, db.UpdateMs, "update_ms");
                T.Check(db.Find("plant.tank1.level") != null, "lookup is case-insensitive");
                T.Eq(TagType.Float, db.Find("Plant.Tank1.Level").Type, "float type");
                T.Eq(VT.R4, db.Find("Plant.Tank1.Level").CanonicalVt, "VT_R4");
                T.Eq(VT.BOOL, db.Find("Plant.Pump1.Running").CanonicalVt, "VT_BOOL");
                T.Eq(VT.I2, db.Find("Plant.Pump1.Speed").CanonicalVt, "VT_I2");
                T.Eq(VT.UI4, db.Find("Plant.Pump1.Counter").CanonicalVt, "VT_UI4");
                T.Eq(VT.BSTR, db.Find("Root").CanonicalVt, "VT_BSTR");
                T.Check(db.Find("Plant.Line1.Mode").Writable, "writable flag");
                T.Eq("Plant", string.Join(",", db.ChildBranches("")), "root branches");
                T.Eq("Line1,Pump1,Tank1", string.Join(",", db.ChildBranches("Plant")), "Plant branches");
                T.Eq("Root", string.Join(",", db.ChildLeaves("").Select(t => t.Name)), "root leaves");
                T.Eq(2, db.ChildLeaves("Plant.Tank1").Count(), "Tank1 leaves");
                T.Eq(7, db.Descendants("Plant").Count(), "Plant descendants");
                T.Check(TagDatabase.MatchFilter("Level", "Lev*"), "wildcard *");
                T.Check(TagDatabase.MatchFilter("Pump1", "Pump#"), "wildcard #");
                T.Check(!TagDatabase.MatchFilter("Level", "Sp*"), "wildcard mismatch");
                var builtIn = TagDatabase.Load();
                T.Check(builtIn.Tags.Count > 0, $"default config loads ({builtIn.Source}, {builtIn.Tags.Count} tags)");
            });

            T.Run("Simulation", () =>
            {
                var db = TestConfig.Db();
                var t0 = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
                var level = db.Find("Plant.Tank1.Level");
                var values = Enumerable.Range(0, 120).Select(i => (float)level.SimValueAt(t0.AddSeconds(i))).ToList();
                T.Check(values.All(v => v >= 0 && v <= 100), "sine stays in [min,max]");
                T.Check(values.Max() > 95 && values.Min() < 5, "sine covers the range over a period");
                T.Eq(level.SimValueAt(t0.AddSeconds(7)), level.SimValueAt(t0.AddSeconds(7)), "deterministic");

                var speed = db.Find("Plant.Pump1.Speed");
                T.Check(speed.SimValueAt(t0) is short, "int16 tag yields short");
                var running = db.Find("Plant.Pump1.Running");
                T.Check(running.SimValueAt(t0) is bool, "bool tag yields bool");
                T.Check(!Equals(running.SimValueAt(t0.AddSeconds(1)), running.SimValueAt(t0.AddSeconds(11))), "square toggles every period/2");

                var counter = db.Find("Plant.Pump1.Counter");
                var c1 = (uint)counter.SimValueAt(t0.AddSeconds(10));
                var c2 = (uint)counter.SimValueAt(t0.AddSeconds(15));
                T.Eq(5u, c2 - c1, "counter adds step every period");

                var p = db.Find("Plant.Line1.Pressure");
                var pv = Enumerable.Range(0, 300).Select(i => (double)p.SimValueAt(t0.AddSeconds(i))).ToList();
                T.Check(pv.All(v => v >= 2 && v <= 6), "random stays in [min,max]");
                T.Check(pv.Distinct().Count() > 50, "random varies");

                var sp = db.Find("Plant.Tank1.Setpoint");
                T.Eq(42.5f, (float)sp.CurrentValue(DateTime.UtcNow, db.UpdateMs, out _), "constant uses initial");
                sp.Write(55.0, DateTime.UtcNow, db.UpdateMs);
                T.Eq(55f, (float)sp.CurrentValue(DateTime.UtcNow.AddMinutes(1), db.UpdateMs, out _), "constant keeps written value");
            });

            T.Run("Variant conversion", () =>
            {
                T.Hr(HR.S_OK, VariantConvert.TryChange(12.6f, VT.I4, out var r1), "R4 -> I4");
                T.Eq((object)13, r1, "rounded");
                T.Hr(HR.S_OK, VariantConvert.TryChange(true, VT.BSTR, out var r2), "BOOL -> BSTR");
                T.Eq((object)"True", r2, "bool string");
                T.Hr(HR.OPC_E_RANGE, VariantConvert.TryChange(70000.0, VT.I2, out _), "overflow -> OPC_E_RANGE");
                T.Hr(HR.OPC_E_BADTYPE, VariantConvert.TryChange("abc", VT.R8, out _), "bad string -> OPC_E_BADTYPE");
            });

            T.Run("HDA relative time", () =>
            {
                var now = new DateTime(2026, 6, 15, 10, 30, 45, DateTimeKind.Utc);
                T.Check(HdaTime.TryParse("NOW", now, out var a) && a == now, "NOW");
                T.Check(HdaTime.TryParse("NOW-1H", now, out var b) && b == now.AddHours(-1), "NOW-1H");
                T.Check(HdaTime.TryParse("NOW-10M+30S", now, out var c) && c == now.AddMinutes(-10).AddSeconds(30), "NOW-10M+30S");
                T.Check(HdaTime.TryParse("DAY", now, out var d) && d == now.ToLocalTime().Date.ToUniversalTime(), "DAY = local midnight");
                T.Check(HdaTime.TryParse("now - 2d", now, out var e) && e == now.AddDays(-2), "lower case with spaces");
                T.Check(HdaTime.TryParse("MONTH-1MO", now, out var f) && f.ToLocalTime().Day == 1, "MONTH-1MO");
                T.Check(!HdaTime.TryParse("YESTERDAY", now, out _), "invalid keyword rejected");
            });
        }
    }
}
