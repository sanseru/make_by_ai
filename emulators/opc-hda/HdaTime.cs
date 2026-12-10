using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using OpcClassic.Common.Interop;

namespace OpcHdaEmulator
{
    /// <summary>OPCHDA_TIME handling, including the relative time syntax ("NOW-1H", "DAY-1D+6H", ...).</summary>
    public static class HdaTime
    {
        private static readonly Regex Relative = new Regex(
            @"^\s*(NOW|SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|YEAR)\s*((?:[+-]\s*\d+(?:\.\d+)?\s*(?:MO|S|M|H|D|W|Y)\s*)*)$",
            RegexOptions.IgnoreCase);
        private static readonly Regex Offset = new Regex(@"([+-])\s*(\d+(?:\.\d+)?)\s*(MO|S|M|H|D|W|Y)", RegexOptions.IgnoreCase);

        /// <summary>Parses a relative or absolute time string. Result is UTC.</summary>
        public static bool TryParse(string s, DateTime nowUtc, out DateTime utc)
        {
            utc = DateTime.MinValue;
            if (string.IsNullOrWhiteSpace(s)) return false;
            var m = Relative.Match(s);
            if (m.Success)
            {
                var local = nowUtc.ToLocalTime();
                switch (m.Groups[1].Value.ToUpperInvariant())
                {
                    case "SECOND": local = new DateTime(local.Year, local.Month, local.Day, local.Hour, local.Minute, local.Second, DateTimeKind.Local); break;
                    case "MINUTE": local = new DateTime(local.Year, local.Month, local.Day, local.Hour, local.Minute, 0, DateTimeKind.Local); break;
                    case "HOUR": local = new DateTime(local.Year, local.Month, local.Day, local.Hour, 0, 0, DateTimeKind.Local); break;
                    case "DAY": local = local.Date; break;
                    case "WEEK": local = local.Date.AddDays(-(int)local.DayOfWeek); break;
                    case "MONTH": local = new DateTime(local.Year, local.Month, 1, 0, 0, 0, DateTimeKind.Local); break;
                    case "YEAR": local = new DateTime(local.Year, 1, 1, 0, 0, 0, DateTimeKind.Local); break;
                }
                foreach (Match o in Offset.Matches(m.Groups[2].Value))
                {
                    var n = double.Parse(o.Groups[2].Value, CultureInfo.InvariantCulture) * (o.Groups[1].Value == "-" ? -1 : 1);
                    switch (o.Groups[3].Value.ToUpperInvariant())
                    {
                        case "S": local = local.AddSeconds(n); break;
                        case "M": local = local.AddMinutes(n); break;
                        case "H": local = local.AddHours(n); break;
                        case "D": local = local.AddDays(n); break;
                        case "W": local = local.AddDays(7 * n); break;
                        case "MO": local = local.AddMonths((int)n); break;
                        case "Y": local = local.AddYears((int)n); break;
                    }
                }
                utc = local.ToUniversalTime();
                return true;
            }
            if (DateTime.TryParse(s, CultureInfo.CurrentCulture, DateTimeStyles.AssumeLocal | DateTimeStyles.AdjustToUniversal, out utc) ||
                DateTime.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal | DateTimeStyles.AdjustToUniversal, out utc))
            {
                utc = DateTime.SpecifyKind(utc, DateTimeKind.Utc);
                return true;
            }
            return false;
        }

        /// <summary>
        /// Reads an OPCHDA_TIME. Returns S_OK with null when the time is "not specified" (ftTime 0 and no string),
        /// E_INVALIDARG for an unparsable string.
        /// </summary>
        public static int Read(IntPtr p, DateTime nowUtc, out DateTime? utc)
        {
            utc = null;
            if (p == IntPtr.Zero) return HR.S_OK;
            var t = (OPCHDA_TIME)Marshal.PtrToStructure(p, typeof(OPCHDA_TIME));
            if (t.bString != 0)
            {
                var s = t.szTime == IntPtr.Zero ? null : Marshal.PtrToStringUni(t.szTime);
                if (string.IsNullOrWhiteSpace(s)) return HR.S_OK;
                if (!TryParse(s, nowUtc, out var v)) return HR.E_INVALIDARG;
                utc = v;
                return HR.S_OK;
            }
            var ft = ComMem.FromFILETIME(t.ftTime);
            if (ft > 0) utc = DateTime.FromFileTimeUtc(ft);
            return HR.S_OK;
        }

        /// <summary>Writes the resolved time back into ftTime (the [in,out] contract of the spec).</summary>
        public static void WriteBack(IntPtr p, DateTime? utc)
        {
            if (p == IntPtr.Zero || utc == null) return;
            var t = (OPCHDA_TIME)Marshal.PtrToStructure(p, typeof(OPCHDA_TIME));
            t.ftTime = ComMem.ToFILETIME(utc.Value);
            Marshal.StructureToPtr(t, p, false);
        }
    }
}
