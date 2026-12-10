using System;
using System.Globalization;
using OpcClassic.Common.Interop;

namespace OpcClassic.Common.Tags
{
    public enum TagType { Bool, Int16, UInt16, Int32, UInt32, Float, Double, String }

    public enum SimKind { Constant, Sine, Ramp, Random, Square, Counter }

    /// <summary>
    /// One simulated tag. The simulated value is a pure function of time (seconds since the Unix epoch),
    /// so the DA server (live values) and the HDA server (history) produce the same signal without sharing
    /// state, and history can be generated for any time range.
    /// </summary>
    public sealed class Tag
    {
        public string Name { get; set; }
        public TagType Type { get; set; } = TagType.Double;
        public bool Writable { get; set; }
        public string Unit { get; set; }
        public string Description { get; set; }
        public object Initial { get; set; }
        public SimKind Kind { get; set; } = SimKind.Constant;
        public double? Min { get; set; }
        public double? Max { get; set; }
        public double Period { get; set; } = 60;
        public double? Step { get; set; }

        /// <summary>Server-side index, used as a stable handle base.</summary>
        public int Index { get; internal set; }

        private readonly object _lock = new object();
        private object _override;
        private DateTime _overrideUntil;
        private DateTime _overrideTime;

        public short CanonicalVt
        {
            get
            {
                switch (Type)
                {
                    case TagType.Bool: return VT.BOOL;
                    case TagType.Int16: return VT.I2;
                    case TagType.UInt16: return VT.UI2;
                    case TagType.Int32: return VT.I4;
                    case TagType.UInt32: return VT.UI4;
                    case TagType.Float: return VT.R4;
                    case TagType.String: return VT.BSTR;
                    default: return VT.R8;
                }
            }
        }

        public bool IsAnalog => Type != TagType.Bool && Type != TagType.String;

        public bool HasRange => Min.HasValue && Max.HasValue && Max.Value > Min.Value;

        /// <summary>Discrete signals are stepped (hold last value) rather than interpolated in history.</summary>
        public bool IsStepped => !IsAnalog || Kind == SimKind.Square || Kind == SimKind.Counter || Kind == SimKind.Constant
                                 || Type == TagType.Int16 || Type == TagType.UInt16 || Type == TagType.Int32 || Type == TagType.UInt32;

        public double Lo => Min ?? 0;
        public double Hi => Max ?? (Kind == SimKind.Constant ? 0 : 100);

        // ------------------------------------------------------------------ simulation

        public static double Seconds(DateTime utc) => (utc - DateTime.SpecifyKind(new DateTime(1970, 1, 1), DateTimeKind.Utc)).TotalSeconds;

        /// <summary>Pure simulated value at a time, converted to the tag's type.</summary>
        public object SimValueAt(DateTime utc) => Coerce(SimRaw(Seconds(utc)));

        /// <summary>Raw simulated value as a double (or bool/string for constants).</summary>
        public object SimRaw(double t)
        {
            var lo = Lo;
            var hi = Hi;
            var period = Period > 0 ? Period : 60;
            switch (Kind)
            {
                case SimKind.Sine:
                {
                    var mid = (lo + hi) / 2;
                    var amp = (hi - lo) / 2;
                    return mid + amp * Math.Sin(2 * Math.PI * Frac(t / period));
                }
                case SimKind.Ramp:
                    return lo + (hi - lo) * Frac(t / period);
                case SimKind.Square:
                {
                    var high = ((long)Math.Floor(2 * t / period) & 1) == 1;
                    if (Type == TagType.Bool) return high;
                    return high ? hi : lo;
                }
                case SimKind.Counter:
                {
                    var step = Step ?? 1;
                    var p = Period > 0 ? Period : 1;
                    var n = Math.Floor(t / p);
                    var start = ToDouble(Initial) ?? 0;
                    double span;
                    double baseValue;
                    if (Min.HasValue && Max.HasValue && Max.Value > Min.Value)
                    {
                        baseValue = Min.Value;
                        span = Max.Value - Min.Value + (IsIntegerType ? 1 : 0);
                    }
                    else
                    {
                        baseValue = 0;
                        span = TypeSpan();
                    }
                    var v = start - baseValue + n * step;
                    v %= span;
                    if (v < 0) v += span;
                    return baseValue + v;
                }
                case SimKind.Random:
                    return RandomWalk(t, lo, hi);
                default:
                    return Initial ?? DefaultValue();
            }
        }

        private bool IsIntegerType => Type == TagType.Int16 || Type == TagType.UInt16 || Type == TagType.Int32 || Type == TagType.UInt32;

        private double TypeSpan()
        {
            switch (Type)
            {
                case TagType.Int16: return 32768;
                case TagType.UInt16: return 65536;
                case TagType.Int32: return int.MaxValue + 1.0;
                case TagType.UInt32: return uint.MaxValue + 1.0;
                default: return 1e9;
            }
        }

        /// <summary>
        /// Deterministic bounded "random walk": smooth value noise over coarse knots plus a per-tick jitter
        /// of at most <c>step</c>. Same output for the same time in every process.
        /// </summary>
        private double RandomWalk(double t, double lo, double hi)
        {
            var tick = Period > 0 && Kind == SimKind.Random && PeriodExplicit ? Period : 1.0;
            var n = Math.Floor(t / tick);
            const double knotTicks = 20;
            var k = Math.Floor(n / knotTicks);
            var f = (n - k * knotTicks) / knotTicks;
            var a = Hash01(k);
            var b = Hash01(k + 1);
            var s = f * f * (3 - 2 * f);
            var baseV = lo + (hi - lo) * (0.1 + 0.8 * (a + (b - a) * s));
            var step = Step ?? (hi - lo) / 100;
            var v = baseV + (Hash01(n * 7919 + 13) * 2 - 1) * step;
            return Math.Max(lo, Math.Min(hi, v));
        }

        internal bool PeriodExplicit { get; set; }

        private double Hash01(double x)
        {
            unchecked
            {
                var h = (ulong)(long)x * 0x9E3779B97F4A7C15UL ^ (ulong)Name.GetHashCodeStable() * 0xC2B2AE3D27D4EB4FUL;
                h ^= h >> 33; h *= 0xFF51AFD7ED558CCDUL; h ^= h >> 33; h *= 0xC4CEB9FE1A85EC53UL; h ^= h >> 33;
                return (h >> 11) * (1.0 / (1UL << 53));
            }
        }

        private static double Frac(double x) => x - Math.Floor(x);

        // ------------------------------------------------------------------ live value (DA)

        /// <summary>Current value: a client write overrides the simulation until the next update tick
        /// (or permanently for constant tags).</summary>
        public object CurrentValue(DateTime utc, int updateMs, out DateTime timestamp)
        {
            lock (_lock)
            {
                if (_override != null && (Kind == SimKind.Constant || utc < _overrideUntil))
                {
                    timestamp = _overrideTime;
                    return _override;
                }
            }
            timestamp = utc;
            return SimValueAt(utc);
        }

        public void Write(object value, DateTime utc, int updateMs)
        {
            var v = Coerce(value);
            lock (_lock)
            {
                _override = v;
                _overrideTime = utc;
                _overrideUntil = utc.AddMilliseconds(Math.Max(updateMs, 100));
                if (Kind == SimKind.Constant) Initial = v;
            }
        }

        // ------------------------------------------------------------------ type handling

        public object DefaultValue()
        {
            switch (Type)
            {
                case TagType.Bool: return false;
                case TagType.String: return "";
                default: return 0.0;
            }
        }

        /// <summary>Converts any value to this tag's canonical CLR type. Throws on failure.</summary>
        public object Coerce(object value)
        {
            var inv = CultureInfo.InvariantCulture;
            if (value == null) value = DefaultValue();
            switch (Type)
            {
                case TagType.Bool:
                    if (value is string bs) return bs.Trim() == "1" || bs.Trim().Equals("true", StringComparison.OrdinalIgnoreCase);
                    return Convert.ToDouble(value, inv) != 0;
                case TagType.Int16: return Convert.ToInt16(RoundIfReal(value), inv);
                case TagType.UInt16: return Convert.ToUInt16(RoundIfReal(value), inv);
                case TagType.Int32: return Convert.ToInt32(RoundIfReal(value), inv);
                case TagType.UInt32: return Convert.ToUInt32(RoundIfReal(value), inv);
                case TagType.Float: return Convert.ToSingle(value is bool b1 ? (b1 ? 1 : 0) : value, inv);
                case TagType.String: return Convert.ToString(value, inv);
                default: return Convert.ToDouble(value is bool b2 ? (b2 ? 1 : 0) : value, inv);
            }
        }

        private static object RoundIfReal(object v)
        {
            if (v is double d) return Math.Round(d);
            if (v is float f) return Math.Round(f);
            if (v is bool b) return b ? 1 : 0;
            return v;
        }

        public static double? ToDouble(object v)
        {
            if (v == null) return null;
            if (v is bool b) return b ? 1 : 0;
            try { return Convert.ToDouble(v, CultureInfo.InvariantCulture); }
            catch { return null; }
        }

        public override string ToString() => Name;
    }

    internal static class StableHash
    {
        /// <summary>FNV-1a; string.GetHashCode is not stable across processes/runtimes.</summary>
        public static int GetHashCodeStable(this string s)
        {
            unchecked
            {
                var h = (int)2166136261;
                foreach (var c in s ?? "") { h ^= c; h *= 16777619; }
                return h;
            }
        }
    }
}
