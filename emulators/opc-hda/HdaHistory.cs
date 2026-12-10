using System;
using System.Collections.Generic;
using System.Linq;
using OpcClassic.Common.Interop;
using OpcClassic.Common.Tags;

namespace OpcHdaEmulator
{
    public struct HdaValue
    {
        public DateTime Time;
        public object Value;
        public int Quality;

        public HdaValue(DateTime time, object value, int quality) { Time = time; Value = value; Quality = quality; }
    }

    /// <summary>
    /// Generates history from the tags' time functions. Raw samples sit on a fixed grid
    /// (settings.hda_raw_interval_s, default 10 s) aligned to the Unix epoch, up to "now".
    /// </summary>
    public sealed class HdaHistory
    {
        public const int MaxReturnValues = 100000;
        public const int RawQuality = OpcConst.OPCHDA_RAW | OpcConst.QUALITY_GOOD;

        private readonly long _ticks;

        public HdaHistory(double rawIntervalSeconds)
        {
            _ticks = Math.Max(TimeSpan.TicksPerMillisecond, (long)(rawIntervalSeconds * TimeSpan.TicksPerSecond));
        }

        public TimeSpan RawInterval => TimeSpan.FromTicks(_ticks);

        private static readonly long Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).Ticks;

        public DateTime Floor(DateTime t)
        {
            var rel = t.Ticks - Epoch;
            var f = rel - Mod(rel, _ticks);
            return new DateTime(Epoch + f, DateTimeKind.Utc);
        }

        public DateTime Ceil(DateTime t)
        {
            var f = Floor(t);
            return f == t ? f : f.AddTicks(_ticks);
        }

        public bool OnGrid(DateTime t) => Floor(t) == t;

        private static long Mod(long a, long b) { var r = a % b; return r < 0 ? r + b : r; }

        public HdaValue Raw(Tag tag, DateTime t) => new HdaValue(t, tag.SimValueAt(t), RawQuality);

        /// <summary>Raw samples in [from, to] ascending (both inclusive), at most max+1 so callers can detect "more".</summary>
        public List<HdaValue> RawRange(Tag tag, DateTime from, DateTime to, int max)
        {
            var list = new List<HdaValue>();
            for (var t = Ceil(from); t <= to && list.Count <= max; t = t.AddTicks(_ticks)) list.Add(Raw(tag, t));
            return list;
        }

        /// <summary>Raw samples in [to, from] descending.</summary>
        public List<HdaValue> RawRangeDescending(Tag tag, DateTime from, DateTime to, int max)
        {
            var list = new List<HdaValue>();
            for (var t = Floor(from); t >= to && list.Count <= max; t = t.AddTicks(-_ticks)) list.Add(Raw(tag, t));
            return list;
        }

        /// <summary>Value at any time: raw on the grid, otherwise interpolated (or stepped for discrete tags).</summary>
        public HdaValue At(Tag tag, DateTime t, DateTime now)
        {
            if (t > now) return new HdaValue(t, null, OpcConst.OPCHDA_NODATA);
            if (OnGrid(t)) return Raw(tag, t);
            var a = Floor(t);
            var b = a.AddTicks(_ticks);
            var va = tag.SimValueAt(a);
            if (tag.IsStepped || b > now) return new HdaValue(t, va, OpcConst.OPCHDA_INTERPOLATED | OpcConst.QUALITY_GOOD);
            var da = Tag.ToDouble(va);
            var db = Tag.ToDouble(tag.SimValueAt(b));
            if (!da.HasValue || !db.HasValue) return new HdaValue(t, va, OpcConst.OPCHDA_INTERPOLATED | OpcConst.QUALITY_GOOD);
            var f = (double)(t - a).Ticks / _ticks;
            object v;
            try { v = tag.Coerce(da.Value + (db.Value - da.Value) * f); }
            catch { v = va; }
            return new HdaValue(t, v, OpcConst.OPCHDA_INTERPOLATED | OpcConst.QUALITY_GOOD);
        }

        // ------------------------------------------------------------------ aggregates

        public static readonly (int Id, string Name, string Desc)[] Aggregates =
        {
            (OpcConst.OPCHDA_INTERPOLATIVE, "Interpolative", "Interpolated value at the start of each interval"),
            (OpcConst.OPCHDA_TOTAL, "Total", "Time integral of the data over the interval (value x seconds)"),
            (OpcConst.OPCHDA_AVERAGE, "Average", "Arithmetic mean of the raw values"),
            (OpcConst.OPCHDA_TIMEAVERAGE, "Time Average", "Time-weighted average"),
            (OpcConst.OPCHDA_COUNT, "Count", "Number of raw values"),
            (OpcConst.OPCHDA_STDEV, "Standard Deviation", "Standard deviation of the raw values"),
            (OpcConst.OPCHDA_MINIMUMACTUALTIME, "Minimum Actual Time", "Minimum value with its actual timestamp"),
            (OpcConst.OPCHDA_MINIMUM, "Minimum", "Minimum value"),
            (OpcConst.OPCHDA_MAXIMUMACTUALTIME, "Maximum Actual Time", "Maximum value with its actual timestamp"),
            (OpcConst.OPCHDA_MAXIMUM, "Maximum", "Maximum value"),
            (OpcConst.OPCHDA_START, "Start", "First raw value in the interval"),
            (OpcConst.OPCHDA_END, "End", "Last raw value in the interval"),
            (OpcConst.OPCHDA_DELTA, "Delta", "Last minus first raw value"),
            (OpcConst.OPCHDA_REGSLOPE, "Regression Slope", "Slope of the least-squares line (per second)"),
            (OpcConst.OPCHDA_REGCONST, "Regression Constant", "Intercept of the least-squares line at the interval start"),
            (OpcConst.OPCHDA_REGDEV, "Regression Deviation", "Standard deviation of the regression residuals"),
            (OpcConst.OPCHDA_VARIANCE, "Variance", "Variance of the raw values"),
            (OpcConst.OPCHDA_RANGE, "Range", "Maximum minus minimum"),
            (OpcConst.OPCHDA_DURATIONGOOD, "Duration Good", "Seconds with good quality"),
            (OpcConst.OPCHDA_DURATIONBAD, "Duration Bad", "Seconds with bad quality"),
            (OpcConst.OPCHDA_PERCENTGOOD, "Percent Good", "Percent of the interval with good quality"),
            (OpcConst.OPCHDA_PERCENTBAD, "Percent Bad", "Percent of the interval with bad quality"),
            (OpcConst.OPCHDA_WORSTQUALITY, "Worst Quality", "Worst quality in the interval"),
        };

        public static bool IsSupportedAggregate(int id) => Aggregates.Any(a => a.Id == id);

        /// <summary>Computes one aggregate over the interval [a, b) (a &lt; b). Returns null value with NODATA quality when nothing is available.</summary>
        public HdaValue Aggregate(Tag tag, int aggregate, DateTime a, DateTime b, DateTime timestamp, DateTime now)
        {
            if (a >= now) return new HdaValue(timestamp, null, OpcConst.OPCHDA_NODATA);
            var partial = b > now;
            var end = partial ? now : b;
            var calc = OpcConst.OPCHDA_CALCULATED | OpcConst.QUALITY_GOOD | (partial ? OpcConst.OPCHDA_PARTIAL : 0);
            var seconds = (end - a).TotalSeconds;

            if (aggregate == OpcConst.OPCHDA_INTERPOLATIVE)
            {
                var v = At(tag, a, now);
                return new HdaValue(timestamp, v.Value, v.Quality);
            }

            // Raw samples in [a, end); avoid unbounded work on huge intervals by sampling evenly.
            var raw = RawRange(tag, a, end, MaxReturnValues).Where(v => v.Time < end || (end == now && v.Time == end)).ToList();
            var interpolatedOnly = false;
            if (raw.Count == 0)
            {
                raw.Add(At(tag, a, now));
                interpolatedOnly = true;
            }
            if (interpolatedOnly) calc |= OpcConst.OPCHDA_INTERPOLATED;

            switch (aggregate)
            {
                case OpcConst.OPCHDA_COUNT: return new HdaValue(timestamp, interpolatedOnly ? 0 : raw.Count, calc);
                case OpcConst.OPCHDA_START: return new HdaValue(timestamp, raw[0].Value, calc);
                case OpcConst.OPCHDA_END: return new HdaValue(timestamp, raw[raw.Count - 1].Value, calc);
                case OpcConst.OPCHDA_DURATIONGOOD: return new HdaValue(timestamp, seconds, calc);
                case OpcConst.OPCHDA_DURATIONBAD: return new HdaValue(timestamp, 0.0, calc);
                case OpcConst.OPCHDA_PERCENTGOOD: return new HdaValue(timestamp, 100.0, calc);
                case OpcConst.OPCHDA_PERCENTBAD: return new HdaValue(timestamp, 0.0, calc);
                case OpcConst.OPCHDA_WORSTQUALITY: return new HdaValue(timestamp, (int)OpcConst.QUALITY_GOOD, calc);
            }

            var xs = raw.Select(r => Tag.ToDouble(r.Value)).ToList();
            if (xs.Any(x => !x.HasValue)) return new HdaValue(timestamp, null, OpcConst.OPCHDA_NODATA | OpcConst.QUALITY_BAD);
            var ys = xs.Select(x => x.Value).ToArray();
            var mean = ys.Average();
            double Variance() => ys.Length < 2 ? 0 : ys.Sum(y => (y - mean) * (y - mean)) / (ys.Length - 1);

            switch (aggregate)
            {
                case OpcConst.OPCHDA_AVERAGE: return new HdaValue(timestamp, mean, calc);
                case OpcConst.OPCHDA_TIMEAVERAGE: return new HdaValue(timestamp, TimeAverage(tag, a, end, now), calc);
                case OpcConst.OPCHDA_TOTAL: return new HdaValue(timestamp, TimeAverage(tag, a, end, now) * seconds, calc);
                case OpcConst.OPCHDA_STDEV: return new HdaValue(timestamp, Math.Sqrt(Variance()), calc);
                case OpcConst.OPCHDA_VARIANCE: return new HdaValue(timestamp, Variance(), calc);
                case OpcConst.OPCHDA_MINIMUM: return new HdaValue(timestamp, ys.Min(), calc);
                case OpcConst.OPCHDA_MAXIMUM: return new HdaValue(timestamp, ys.Max(), calc);
                case OpcConst.OPCHDA_RANGE: return new HdaValue(timestamp, ys.Max() - ys.Min(), calc);
                case OpcConst.OPCHDA_DELTA: return new HdaValue(timestamp, ys[ys.Length - 1] - ys[0], calc);
                case OpcConst.OPCHDA_MINIMUMACTUALTIME:
                {
                    var i = Array.IndexOf(ys, ys.Min());
                    return new HdaValue(raw[i].Time, ys[i], calc);
                }
                case OpcConst.OPCHDA_MAXIMUMACTUALTIME:
                {
                    var i = Array.IndexOf(ys, ys.Max());
                    return new HdaValue(raw[i].Time, ys[i], calc);
                }
                case OpcConst.OPCHDA_REGSLOPE:
                case OpcConst.OPCHDA_REGCONST:
                case OpcConst.OPCHDA_REGDEV:
                {
                    var ts = raw.Select(r => (r.Time - a).TotalSeconds).ToArray();
                    var tm = ts.Average();
                    var sxx = ts.Sum(t => (t - tm) * (t - tm));
                    var slope = sxx == 0 ? 0 : ts.Select((t, i) => (t - tm) * (ys[i] - mean)).Sum() / sxx;
                    var intercept = mean - slope * tm;
                    if (aggregate == OpcConst.OPCHDA_REGSLOPE) return new HdaValue(timestamp, slope, calc);
                    if (aggregate == OpcConst.OPCHDA_REGCONST) return new HdaValue(timestamp, intercept, calc);
                    var res = ts.Select((t, i) => ys[i] - (intercept + slope * t)).ToArray();
                    var dev = res.Length < 3 ? 0 : Math.Sqrt(res.Sum(r => r * r) / (res.Length - 2));
                    return new HdaValue(timestamp, dev, calc);
                }
                default:
                    return new HdaValue(timestamp, null, OpcConst.QUALITY_BAD);
            }
        }

        /// <summary>Trapezoidal (or stepped) time-weighted average over [a, end] using interpolated bounds.</summary>
        private double TimeAverage(Tag tag, DateTime a, DateTime end, DateTime now)
        {
            if (end <= a) return Tag.ToDouble(At(tag, a, now).Value) ?? 0;
            var points = new List<HdaValue> { At(tag, a, now) };
            points.AddRange(RawRange(tag, a, end, MaxReturnValues).Where(v => v.Time > a && v.Time < end));
            points.Add(At(tag, end, now));
            double area = 0;
            for (var i = 0; i < points.Count - 1; i++)
            {
                var y0 = Tag.ToDouble(points[i].Value) ?? 0;
                var y1 = Tag.ToDouble(points[i + 1].Value) ?? 0;
                var dt = (points[i + 1].Time - points[i].Time).TotalSeconds;
                area += tag.IsStepped ? y0 * dt : (y0 + y1) / 2 * dt;
            }
            return area / (end - a).TotalSeconds;
        }
    }
}
