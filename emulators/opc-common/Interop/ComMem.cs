using System;
using FILETIME = System.Runtime.InteropServices.ComTypes.FILETIME;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

namespace OpcClassic.Common.Interop
{
    /// <summary>CoTaskMem helpers. Everything returned to a client is allocated here and freed by the client.</summary>
    public static class ComMem
    {
        public static readonly int VariantSize = IntPtr.Size == 8 ? 24 : 16;

        public static IntPtr Alloc(int bytes)
        {
            var p = Marshal.AllocCoTaskMem(Math.Max(bytes, 1));
            for (var i = 0; i < bytes; i++) Marshal.WriteByte(p, i, 0);
            return p;
        }

        public static IntPtr AllocInts(IReadOnlyList<int> values)
        {
            var p = Alloc(values.Count * 4);
            for (var i = 0; i < values.Count; i++) Marshal.WriteInt32(p, i * 4, values[i]);
            return p;
        }

        public static IntPtr AllocShorts(IReadOnlyList<short> values)
        {
            var p = Alloc(values.Count * 2);
            for (var i = 0; i < values.Count; i++) Marshal.WriteInt16(p, i * 2, values[i]);
            return p;
        }

        public static IntPtr AllocString(string s) => s == null ? IntPtr.Zero : Marshal.StringToCoTaskMemUni(s);

        /// <summary>Allocates an array of LPWSTR (each string allocated separately).</summary>
        public static IntPtr AllocStrings(IReadOnlyList<string> values)
        {
            var p = Alloc(values.Count * IntPtr.Size);
            for (var i = 0; i < values.Count; i++) Marshal.WriteIntPtr(p, i * IntPtr.Size, AllocString(values[i]));
            return p;
        }

        public static void WriteVariant(IntPtr dest, object value)
        {
            // VariantInit: zero the slot (VT_EMPTY) first.
            for (var i = 0; i < VariantSize; i++) Marshal.WriteByte(dest, i, 0);
            if (value != null) Marshal.GetNativeVariantForObject(value, dest);
        }

        public static IntPtr AllocVariants(IReadOnlyList<object> values)
        {
            var p = Alloc(values.Count * VariantSize);
            for (var i = 0; i < values.Count; i++) WriteVariant(p + i * VariantSize, values[i]);
            return p;
        }

        public static object ReadVariant(IntPtr p) => Marshal.GetObjectForNativeVariant(p);

        public static void WriteFileTime(IntPtr dest, DateTime utc)
        {
            Marshal.WriteInt64(dest, ToFileTime(utc));
        }

        public static IntPtr AllocFileTimes(IReadOnlyList<DateTime> values)
        {
            var p = Alloc(values.Count * 8);
            for (var i = 0; i < values.Count; i++) WriteFileTime(p + i * 8, values[i]);
            return p;
        }

        public static long ToFileTime(DateTime utc)
        {
            if (utc == DateTime.MinValue) return 0;
            return utc.ToFileTimeUtc();
        }

        public static DateTime FromFileTime(long ft) => ft <= 0 ? DateTime.MinValue : DateTime.FromFileTimeUtc(ft);

        public static FILETIME ToFILETIME(DateTime utc)
        {
            var v = ToFileTime(utc);
            return new FILETIME { dwLowDateTime = unchecked((int)(v & 0xFFFFFFFF)), dwHighDateTime = (int)(v >> 32) };
        }

        public static long FromFILETIME(FILETIME ft) => ((long)ft.dwHighDateTime << 32) | (uint)ft.dwLowDateTime;

        public static int[] ReadInts(IntPtr p, int count)
        {
            var r = new int[Math.Max(count, 0)];
            if (p == IntPtr.Zero) return r;
            for (var i = 0; i < r.Length; i++) r[i] = Marshal.ReadInt32(p, i * 4);
            return r;
        }

        public static short[] ReadShorts(IntPtr p, int count)
        {
            var r = new short[Math.Max(count, 0)];
            if (p == IntPtr.Zero) return r;
            for (var i = 0; i < r.Length; i++) r[i] = Marshal.ReadInt16(p, i * 2);
            return r;
        }

        public static long[] ReadInt64s(IntPtr p, int count)
        {
            var r = new long[Math.Max(count, 0)];
            if (p == IntPtr.Zero) return r;
            for (var i = 0; i < r.Length; i++) r[i] = Marshal.ReadInt64(p, i * 8);
            return r;
        }

        public static string[] ReadStrings(IntPtr p, int count)
        {
            var r = new string[Math.Max(count, 0)];
            if (p == IntPtr.Zero) return r;
            for (var i = 0; i < r.Length; i++)
            {
                var s = Marshal.ReadIntPtr(p, i * IntPtr.Size);
                r[i] = s == IntPtr.Zero ? null : Marshal.PtrToStringUni(s);
            }
            return r;
        }

        public static object[] ReadVariants(IntPtr p, int count)
        {
            var r = new object[Math.Max(count, 0)];
            if (p == IntPtr.Zero) return r;
            for (var i = 0; i < r.Length; i++) r[i] = ReadVariant(p + i * VariantSize);
            return r;
        }

        // ---- helpers used by in-process tests and by callback marshalling ----

        public static void Free(IntPtr p)
        {
            if (p != IntPtr.Zero) Marshal.FreeCoTaskMem(p);
        }

        public static void FreeStrings(IntPtr p, int count)
        {
            if (p == IntPtr.Zero) return;
            for (var i = 0; i < count; i++) Free(Marshal.ReadIntPtr(p, i * IntPtr.Size));
            Free(p);
        }

        public static void FreeVariants(IntPtr p, int count)
        {
            if (p == IntPtr.Zero) return;
            for (var i = 0; i < count; i++) NativeMethods.VariantClear(p + i * VariantSize);
            Free(p);
        }

        public static string TakeString(IntPtr p)
        {
            if (p == IntPtr.Zero) return null;
            var s = Marshal.PtrToStringUni(p);
            Free(p);
            return s;
        }

        /// <summary>Returns an AddRef'd interface pointer of the given IID for a managed object (as a client would receive it).</summary>
        public static int QueryInterface(object obj, ref Guid riid, out IntPtr ppv)
        {
            ppv = IntPtr.Zero;
            var unk = Marshal.GetIUnknownForObject(obj);
            try { return Marshal.QueryInterface(unk, ref riid, out ppv); }
            finally { Marshal.Release(unk); }
        }
    }
}
