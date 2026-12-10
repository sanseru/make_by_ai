using System;
using System.Globalization;
using System.Runtime.InteropServices;
using OpcClassic.Common.Interop;

namespace OpcClassic.Common.Tags
{
    /// <summary>VariantChangeType-like conversion between the VARTYPEs the emulators support.</summary>
    public static class VariantConvert
    {
        public static bool IsSupported(short vt)
        {
            switch (vt)
            {
                case VT.EMPTY: case VT.I1: case VT.UI1: case VT.I2: case VT.UI2: case VT.I4: case VT.UI4: case VT.INT: case VT.UINT:
                case VT.I8: case VT.UI8: case VT.R4: case VT.R8: case VT.BOOL: case VT.BSTR: case VT.DATE: case VT.CY:
                    return true;
                default:
                    return false;
            }
        }

        /// <summary>Converts a value to a VARTYPE (VT_EMPTY = leave unchanged). Returns an OPC error code on failure.</summary>
        public static int TryChange(object value, short vt, out object result)
        {
            result = value;
            if (vt == VT.EMPTY || value == null) return HR.S_OK;
            var inv = CultureInfo.InvariantCulture;
            try
            {
                object v = value is bool b && vt != VT.BSTR && vt != VT.BOOL ? (b ? -1 : 0) : value;
                switch (vt)
                {
                    case VT.BOOL:
                        result = value is string s ? (s.Trim() == "1" || s.Trim().Equals("true", StringComparison.OrdinalIgnoreCase))
                                                   : Convert.ToDouble(value, inv) != 0;
                        return HR.S_OK;
                    case VT.I1: result = Convert.ToSByte(Round(v), inv); return HR.S_OK;
                    case VT.UI1: result = Convert.ToByte(Round(v), inv); return HR.S_OK;
                    case VT.I2: result = Convert.ToInt16(Round(v), inv); return HR.S_OK;
                    case VT.UI2: result = Convert.ToUInt16(Round(v), inv); return HR.S_OK;
                    case VT.I4: case VT.INT: result = Convert.ToInt32(Round(v), inv); return HR.S_OK;
                    case VT.UI4: case VT.UINT: result = Convert.ToUInt32(Round(v), inv); return HR.S_OK;
                    case VT.I8: result = Convert.ToInt64(Round(v), inv); return HR.S_OK;
                    case VT.UI8: result = Convert.ToUInt64(Round(v), inv); return HR.S_OK;
                    case VT.R4: result = Convert.ToSingle(v, inv); return HR.S_OK;
                    case VT.R8: result = Convert.ToDouble(v, inv); return HR.S_OK;
                    case VT.CY: result = new CurrencyWrapper(Convert.ToDecimal(v, inv)); return HR.S_OK;
                    case VT.DATE: result = value is DateTime dt ? dt : DateTime.FromOADate(Convert.ToDouble(v, inv)); return HR.S_OK;
                    case VT.BSTR:
                        result = value is bool bb ? (bb ? "True" : "False") : Convert.ToString(value, inv);
                        return HR.S_OK;
                    default:
                        return HR.OPC_E_BADTYPE;
                }
            }
            catch (OverflowException) { return HR.OPC_E_RANGE; }
            catch (Exception) { return HR.OPC_E_BADTYPE; }
        }

        private static object Round(object v)
        {
            if (v is double d) return Math.Round(d);
            if (v is float f) return Math.Round(f);
            if (v is decimal m) return Math.Round(m);
            return v;
        }
    }
}
